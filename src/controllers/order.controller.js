const pool = require("../config/database");
const { sendJob } = require("../services/queue.service");

const generateOrderNumber = () => {
    const timestamp = Date.now();
    const random = Math.floor(Math.random() * 10000);
    return `PF-${timestamp}-${random}`;
};


const placeOrder = async (req, res) => {
    const client = await pool.connect();

    try {
        const { address_id } = req.body;

        if (!address_id) {
            return res.status(400).json({
                success: false,
                message: "address_id is required"
            });
        }

        await client.query("BEGIN");

        // 1. Confirm this address actually belongs to the requesting user
        const addressCheck = await client.query(
            "SELECT id FROM addresses WHERE id = $1 AND user_id = $2",
            [address_id, req.user.id]
        );

        if (addressCheck.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Address not found"
            });
        }

        // 2. Get the user's cart
        const cartResult = await client.query(
            "SELECT id FROM carts WHERE user_id = $1",
            [req.user.id]
        );

        if (cartResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Cart is empty"
            });
        }

        const cartId = cartResult.rows[0].id;

        // 3. Get cart items WITH a row lock on their inventory
        const cartItems = await client.query(
            `
            SELECT
                ci.product_id,
                ci.quantity,
                p.name AS product_name,
                p.price AS unit_price
            FROM cart_items ci
            JOIN products p
                ON ci.product_id = p.id
            WHERE ci.cart_id = $1
            `,
            [cartId]
        );

        if (cartItems.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Cart is empty"
            });
        }

        // 4. Lock inventory rows for every product in the cart, in a stable order
        //    (ordering by product_id prevents deadlocks if two orders overlap on multiple products)
        const productIds = cartItems.rows.map(item => item.product_id);

        const inventoryResult = await client.query(
            `
            SELECT product_id, stock, reserved_stock
            FROM inventory
            WHERE product_id = ANY($1)
            ORDER BY product_id
            FOR UPDATE
            `,
            [productIds]
        );

        const inventoryMap = {};
        inventoryResult.rows.forEach(row => {
            inventoryMap[row.product_id] = row;
        });

        // 5. Calculate totals + build order_items data, checking stock as we go
        let subtotal = 0;
        const orderItemsData = [];

        for (const item of cartItems.rows) {
            const inv = inventoryMap[item.product_id];

            if (!inv || item.quantity > inv.stock) {
                await client.query("ROLLBACK");
                return res.status(409).json({
                    success: false,
                    message: `${item.product_name} no longer has enough stock`
                });
            }

            const lineTotal = parseFloat(item.unit_price) * item.quantity;
            subtotal += lineTotal;

            orderItemsData.push({
                product_id: item.product_id,
                product_name: item.product_name,
                quantity: item.quantity,
                unit_price: item.unit_price,
                total_price: lineTotal.toFixed(2)
            });
        }

        const shippingAmount = 0;
        const taxAmount = 0;
        const discountAmount = 0;
        const totalAmount = subtotal + shippingAmount + taxAmount - discountAmount;

        // 6. Create the order
        const orderNumber = generateOrderNumber();

        const orderResult = await client.query(
            `
            INSERT INTO orders
                (user_id, address_id, order_number, status, subtotal, discount_amount, shipping_amount, tax_amount, total_amount)
            VALUES
                ($1, $2, $3, 'PENDING', $4, $5, $6, $7, $8)
            RETURNING *
            `,
            [req.user.id, address_id, orderNumber, subtotal.toFixed(2), discountAmount, shippingAmount, taxAmount, totalAmount.toFixed(2)]
        );

        const order = orderResult.rows[0];

        // 7. Insert order_items + deduct real stock + release reservation, per item
        for (const item of orderItemsData) {
            await client.query(
                `
                INSERT INTO order_items
                    (order_id, product_id, product_name, quantity, unit_price, total_price)
                VALUES
                    ($1, $2, $3, $4, $5, $6)
                `,
                [order.id, item.product_id, item.product_name, item.quantity, item.unit_price, item.total_price]
            );

            // Stock is permanently consumed; reserved_stock is released
            // (net effect: stock drops, reserved_stock drops, available_stock unchanged)
            await client.query(
                `
                UPDATE inventory
                SET stock = stock - $1,
                    reserved_stock = reserved_stock - $1,
                    updated_at = CURRENT_TIMESTAMP
                WHERE product_id = $2
                `,
                [item.quantity, item.product_id]
            );
        }

        // 8. Clear the cart
        await client.query(
            "DELETE FROM cart_items WHERE cart_id = $1",
            [cartId]
        );

        await client.query("COMMIT");

        await sendJob("ORDER_CONFIRMATION", {
            orderId: order.id,
            orderNumber: order.order_number,
            userId: req.user.id,
            totalAmount: order.total_amount
        });

        res.status(201).json({
            success: true,
            message: "Order placed successfully",
            order,
            items: orderItemsData
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Error placing order:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to place order"
        });
    } finally {
        client.release();
    }
};


const getMyOrders = async (req, res) => {
    try {
        const result = await pool.query(
            `
            SELECT *
            FROM orders
            WHERE user_id = $1
            ORDER BY created_at DESC
            `,
            [req.user.id]
        );

        res.status(200).json({
            success: true,
            count: result.rows.length,
            orders: result.rows
        });

    } catch (error) {
        console.error("Error fetching orders:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch orders"
        });
    }
};


const getOrderById = async (req, res) => {
    try {
        const { id } = req.params;

        const orderResult = await pool.query(
            "SELECT * FROM orders WHERE id = $1 AND user_id = $2",
            [id, req.user.id]
        );

        if (orderResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Order not found"
            });
        }

        const itemsResult = await pool.query(
            "SELECT * FROM order_items WHERE order_id = $1",
            [id]
        );

        res.status(200).json({
            success: true,
            order: orderResult.rows[0],
            items: itemsResult.rows
        });

    } catch (error) {
        console.error("Error fetching order:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch order"
        });
    }
};


module.exports = {
    placeOrder,
    getMyOrders,
    getOrderById
};