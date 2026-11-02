require("dotenv").config();

const {
    ReceiveMessageCommand,
    DeleteMessageCommand
} = require("@aws-sdk/client-sqs");
const sqsClient = require("./config/sqs");

async function handleJob(job) {
    switch (job.type) {
            case "TEST_JOB":
                console.log("Handling TEST_JOB with payload:", job.payload);
            break;
            case "ORDER_CONFIRMATION":
                console.log(
                    `Sending confirmation for order ${job.payload.orderNumber} (id ${job.payload.orderId}), total ${job.payload.totalAmount}`
                );
                break;
    
                default:
                    console.log("Unknown job type, skipping:", job.type);
        }

}

async function pollQueue() {
    console.log("Worker started, polling SQS...");

    while (true) {
        try {
            const response = await sqsClient.send(
                new ReceiveMessageCommand({
                    QueueUrl: process.env.SQS_QUEUE_URL,
                    MaxNumberOfMessages: 5,
                    WaitTimeSeconds: 20
                })
            );

            const messages = response.Messages || [];

            for (const message of messages) {
                try {
                    const job = JSON.parse(message.Body);
                    await handleJob(job);

                    await sqsClient.send(
                        new DeleteMessageCommand({
                            QueueUrl: process.env.SQS_QUEUE_URL,
                            ReceiptHandle: message.ReceiptHandle
                        })
                    );
                    console.log("Job done and deleted:", message.MessageId);
                } catch (err) {
                    console.error("Job failed, will retry later:", message.MessageId, err.message);
                }
            }
        } catch (err) {
            console.error("Polling error:", err.message);
            await new Promise((resolve) => setTimeout(resolve, 5000));
        }
    }
}

pollQueue();