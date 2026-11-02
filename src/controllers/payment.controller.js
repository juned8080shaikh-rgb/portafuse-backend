const pool = require("../config/database");

const generatePaymentReference = () => {
    const timestamp = Date.now();
    const random = Math.floor(Math.random() * 10000);
    return `SANDBOX-${timestamp}-${random}`;
};


const initiatePayment = async (req, res) => {
    const client = await pool.connect();

    try {
        const { orderId } = req.params;

        await client.query("BEGIN");

        // 1. Confirm the order exists, belongs to this user, and is still payable
        const orderResult = await client.query(
            "SELECT id, status, total_amount FROM orders WHERE id = $1 AND user_id = $2",
            [orderId, req.user.id]
        );

        if (orderResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Order not found"
            });
        }

        const order = orderResult.rows[0];

        if (order.status !== "PENDING") {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                message: `Order is already ${order.status}, cannot initiate payment`
            });
        }

        // 2. Prevent creating a second payment if one is already in progress
        const existingPayment = await client.query(
            "SELECT id FROM payments WHERE order_id = $1 AND status = 'PENDING'",
            [orderId]
        );

        if (existingPayment.rows.length > 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                message: "A payment is already pending for this order",
                paymentId: existingPayment.rows[0].id
            });
        }

        // 3. Create the payment record
        const paymentReference = generatePaymentReference();

        const paymentResult = await client.query(
            `
            INSERT INTO payments
                (order_id, payment_provider, payment_reference, amount, status)
            VALUES
                ($1, 'SANDBOX', $2, $3, 'PENDING')
            RETURNING *
            `,
            [orderId, paymentReference, order.total_amount]
        );

        await client.query("COMMIT");

        res.status(201).json({
            success: true,
            message: "Payment initiated",
            payment: paymentResult.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Error initiating payment:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to initiate payment"
        });
    } finally {
        client.release();
    }
};


const simulatePayment = async (req, res) => {
    const client = await pool.connect();

    try {
        const { orderId } = req.params;
        const { outcome } = req.body;

        if (!["success", "failure"].includes(outcome)) {
            return res.status(400).json({
                success: false,
                message: "outcome must be 'success' or 'failure'"
            });
        }

        await client.query("BEGIN");

        // 1. Find the pending payment for this order, owned by this user
        const paymentResult = await client.query(
            `
            SELECT p.id, p.status, p.order_id
            FROM payments p
            JOIN orders o ON p.order_id = o.id
            WHERE p.order_id = $1
              AND o.user_id = $2
              AND p.status = 'PENDING'
            `,
            [orderId, req.user.id]
        );

        if (paymentResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "No pending payment found for this order"
            });
        }

        const payment = paymentResult.rows[0];

        const paymentStatus = outcome === "success" ? "SUCCESS" : "FAILED";
        const orderStatus = outcome === "success" ? "PAID" : "PAYMENT_FAILED";

        // 2. Update the payment
        const updatedPayment = await client.query(
            `
            UPDATE payments
            SET status = $1,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $2
            RETURNING *
            `,
            [paymentStatus, payment.id]
        );

        // 3. Update the order to match
        const updatedOrder = await client.query(
            `
            UPDATE orders
            SET status = $1,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $2
            RETURNING *
            `,
            [orderStatus, orderId]
        );

        await client.query("COMMIT");

        res.status(200).json({
            success: true,
            message: `Payment ${outcome}`,
            payment: updatedPayment.rows[0],
            order: updatedOrder.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Error simulating payment:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to process payment"
        });
    } finally {
        client.release();
    }
};


const getPaymentForOrder = async (req, res) => {
    try {
        const { orderId } = req.params;

        const result = await pool.query(
            `
            SELECT p.*
            FROM payments p
            JOIN orders o ON p.order_id = o.id
            WHERE p.order_id = $1 AND o.user_id = $2
            ORDER BY p.created_at DESC
            `,
            [orderId, req.user.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "No payments found for this order"
            });
        }

        res.status(200).json({
            success: true,
            payments: result.rows
        });

    } catch (error) {
        console.error("Error fetching payment:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch payment"
        });
    }
};


module.exports = {
    initiatePayment,
    simulatePayment,
    getPaymentForOrder
};