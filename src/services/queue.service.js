const { SendMessageCommand } = require("@aws-sdk/client-sqs");
const sqsClient = require("../config/sqs");

async function sendJob(type, payload = {}) {
    if (!process.env.SQS_QUEUE_URL) {
        console.error("SQS_QUEUE_URL is not set, job not queued:", type);
        return null;
    }

    try {
        const result = await sqsClient.send(
            new SendMessageCommand({
                QueueUrl: process.env.SQS_QUEUE_URL,
                MessageBody: JSON.stringify({
                    type,
                    payload,
                    createdAt: new Date().toISOString()
                })
            })
        );
        return result.MessageId;
    } catch (err) {
        console.error("Failed to queue job:", type, err.message);
        return null;
    }
}

module.exports = { sendJob };