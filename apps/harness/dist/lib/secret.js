"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.whisper = whisper;
exports.loadApiKeys = loadApiKeys;
exports.loadDatabaseCredentials = loadDatabaseCredentials;
function requireEnvironmentValue(name) {
    const value = process.env[name];
    if (!value) {
        throw new Error(`${name} is not configured`);
    }
    return value;
}
async function getSecret(secretArn) {
    const response = await fetch('http://localhost:2773/secretsmanager/get' +
        `?secretId=${encodeURIComponent(secretArn)}`, {
        headers: {
            'X-Aws-Parameters-Secrets-Token': process.env.AWS_SESSION_TOKEN ?? ''
        }
    });
    if (!response.ok) {
        const errorBody = await response.text();
        throw new Error('Failed to retrieve secret: ' +
            `${response.status} ${errorBody}`);
    }
    const responseBody = await response.json();
    if (!responseBody.SecretString) {
        throw new Error('Secret contains no SecretString');
    }
    return JSON.parse(responseBody.SecretString);
}
async function whisper(arn) {
    const secretArn = process.env[arn];
    if (!secretArn) {
        throw new Error(`Secret ${arn} is not configured`);
    }
    return getSecret(secretArn);
}
async function loadApiKeys() {
    if (process.env.API_KEYS_SECRET_ARN) {
        return whisper('API_KEYS_SECRET_ARN');
    }
    return {
        TAVILY_API_KEY: requireEnvironmentValue('TAVILY_API_KEY'),
        OPENROUTER_API_KEY: requireEnvironmentValue('OPENROUTER_API_KEY'),
        GEMINI_API_KEY: process.env.GEMINI_API_KEY ?? '',
        OPENAI_API_KEY: process.env.OPENAI_API_KEY ?? ''
    };
}
async function loadDatabaseCredentials() {
    if (process.env.DB_SECRET_ARN) {
        return whisper('DB_SECRET_ARN');
    }
    return {
        username: process.env.DB_USER ?? requireEnvironmentValue('DB_USERNAME'),
        password: requireEnvironmentValue('DB_PASSWORD')
    };
}
