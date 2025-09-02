# Invoice Generator Backend (AWS CDK)

Serverless backend: API Gateway -> SQS -> Lambda (Node.js) with S3 and DynamoDB. Posts to /invoices enqueue dynamic JSON; Lambda generates a PDF and stores raw JSON + PDF in S3 and metadata in DynamoDB.

## Quick start
- Prereqs: Node 18+, AWS credentials, `cdk bootstrap` run once per account/region.
- Install: `npm install`
- Build: `npm run build`
- Synth: `npm run synth`
- Deploy: `npm run deploy`

## Flow
1) API Gateway REST POST /invoices -> SQS (SendMessage)
2) SQS -> Lambda `invoice-processor`
3) Lambda saves raw data (JSON) and generated PDF to S3 and metadata to DynamoDB

## GitHub Actions
Workflow at `.github/workflows/cdk-deploy.yml`. Set secrets: AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, AWS_ACCOUNT_ID.

## Notes
- RemovalPolicy.DESTROY for dev; change for prod.
- PDF output is generic from payload; customize as needed.