import { Duration, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as apigwv2 from 'aws-cdk-lib/aws-apigateway';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as path from 'path';

export class InvoiceGenStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const bucket = new s3.Bucket(this, 'RawDataBucket', {
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    });

    const table = new dynamodb.Table(this, 'InvoicesTable', {
      partitionKey: { name: 'invoiceId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const queue = new sqs.Queue(this, 'InvoiceQueue', {
      visibilityTimeout: Duration.minutes(5),
      retentionPeriod: Duration.days(4),
    });

    const processor = new nodejs.NodejsFunction(this, 'InvoiceProcessorFn', {
      runtime: lambda.Runtime.NODEJS_20_X,
      entry: path.join(__dirname, '../src/lambdas/invoice-processor.ts'),
      handler: 'handler',
      memorySize: 1024,
      timeout: Duration.minutes(1),
      bundling: { externalModules: ['aws-sdk'] },
      environment: {
        TABLE_NAME: table.tableName,
        BUCKET_NAME: bucket.bucketName,
      },
    });

    table.grantReadWriteData(processor);
    bucket.grantReadWrite(processor);

    // Allow function to put logs/metrics and to write to S3 presigned if needed
    processor.addToRolePolicy(new iam.PolicyStatement({
      actions: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
      resources: ['*'],
    }));

    // SQS event source
    processor.addEventSourceMapping('InvoiceQueueMapping', {
      eventSourceArn: queue.queueArn,
      batchSize: 1,
      enabled: true,
    });
    queue.grantConsumeMessages(processor);

    // API Gateway -> SQS integration (proxy)
    const api = new apigwv2.RestApi(this, 'InvoiceApi', {
      restApiName: 'Invoice Service',
      deployOptions: { stageName: 'prod' },
      defaultCorsPreflightOptions: {
        allowOrigins: apigwv2.Cors.ALL_ORIGINS,
        allowMethods: apigwv2.Cors.ALL_METHODS,
        allowHeaders: ['Content-Type', 'Authorization', 'X-Amz-Date', 'X-Api-Key', 'X-Amz-Security-Token'],
      },
    });

    const putToSqsIntegration = new apigwv2.AwsIntegration({
      service: 'sqs',
      path: `${Stack.of(this).account}/${queue.queueName}`,
      integrationHttpMethod: 'POST',
      options: {
        credentialsRole: new iam.Role(this, 'ApigwSqsRole', {
          assumedBy: new iam.ServicePrincipal('apigateway.amazonaws.com'),
          inlinePolicies: {
            AllowSqsSendMessage: new iam.PolicyDocument({
              statements: [
                new iam.PolicyStatement({
                  actions: ['sqs:SendMessage'],
                  resources: [queue.queueArn],
                }),
              ],
            }),
          },
        }),
        requestParameters: {
          'integration.request.header.Content-Type': "'application/x-www-form-urlencoded'",
        },
        requestTemplates: {
          'application/json': "Action=SendMessage&MessageBody=$util.urlEncode($input.body)",
        },
        integrationResponses: [
          {
            statusCode: '200',
            responseTemplates: {
              'application/json': JSON.stringify({ message: 'Enqueued' }),
            },
          },
        ],
      },
    });

    const invoices = api.root.addResource('invoices');
    invoices.addMethod('POST', putToSqsIntegration, {
      methodResponses: [{ statusCode: '200' }],
    });

    // Output important values
    // (outputs can be added via CfnOutput if needed)
  }
}
