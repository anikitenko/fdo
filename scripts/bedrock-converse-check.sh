#!/usr/bin/env bash
set -euo pipefail

region="${AWS_REGION:-${AWS_DEFAULT_REGION:-$(aws configure get region)}}"
region="${region:-us-east-1}"

aws bedrock-runtime converse \
    --region "$region" \
    --model-id "${BEDROCK_MODEL_ID:-us.anthropic.claude-sonnet-4-6}" \
    --messages '[{"role":"user","content":[{"text":"Reply with exactly: Bedrock Converse access confirmed."}]}]' \
    --inference-config '{"maxTokens":32,"temperature":0}' \
    --query 'output.message.content[0].text' \
    --output text