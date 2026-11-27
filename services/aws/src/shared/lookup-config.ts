import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

const ssm = new SSMClient({});
let usdaApiKeyPromise: Promise<string | undefined> | undefined;

export function getUsdaApiKey(): Promise<string | undefined> {
  usdaApiKeyPromise ??= loadUsdaApiKey();
  return usdaApiKeyPromise;
}

async function loadUsdaApiKey(): Promise<string | undefined> {
  const response = await ssm.send(new GetParameterCommand({
    Name: process.env.USDA_API_KEY_PARAMETER ?? '/food-expiry/usda-api-key',
    WithDecryption: true
  }));
  return response.Parameter?.Value;
}
