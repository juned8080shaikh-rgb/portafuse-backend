const pool = require("../config/database");

const getOrCreateCart = async (userId) => {
    const existing = await pool.query(
        "SELECT id FROM carts WHERE user_id = $1",
        [userId]
    );

    if (existing.rows.length > 0) {
        return existing.rows[0].id;
    }

    const created = await pool.query(
        "INSERT INTO carts (user_id) VALUES ($1) RETURNING id",
        [userId]
    );

    return created.rows[0].id;
};


const getCart = async (req, res) => {
    try {
        const cartId = await getOrCreateCart(req.user.id);

        const result = await pool.query(
            `
            SELECT
                ci.id AS cart_item_id,
                ci.quantity,
                p.id AS product_id,
                p.name,
                p.slug,
                p.price,
                p.image_url,
                (p.price * ci.quantity) AS line_total
            FROM cart_items ci
            JOIN products p
                ON ci.product_id = p.id
            WHERE ci.cart_id = $1
            ORDER BY ci.created_at ASC
            `,
            [cartId]
        );

        const items = result.rows;

        const cartTotal = items.reduce(
            (sum, item) => sum + parseFloat(item.line_total),
            0
        );

        res.status(200).json({
            success: true,
            cartId,
            itemCount: items.length,
            cartTotal: cartTotal.toFixed(2),
            items
        });

    } catch (error) {
        console.error("Error fetching cart:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch cart"
        });
    }
};


const addItemToCart = async (req, res) => {
    const client = await pool.connect();

    try {
        const { product_id, quantity } = req.body;

        if (!product_id || !quantity || quantity <= 0) {
            return res.status(400).json({
                success: false,
                message: "product_id and a positive quantity are required"
            });
        }

        await client.query("BEGIN");

        // Lock the inventory row for this product so no other request
        // can read/modify it until this transaction finishes
        const invResult = await client.query(
            `
            SELECT stock, reserved_stock
            FROM inventory
            WHERE product_id = $1
            FOR UPDATE
            `,
            [product_id]
        );

        if (invResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Product not found or has no inventory record"
            });
        }

        const { stock, reserved_stock } = invResult.rows[0];
        const availableStock = stock - reserved_stock;

        if (quantity > availableStock) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                message: `Only ${availableStock} unit(s) available`
            });
        }

        const cartId = await getOrCreateCart(req.user.id);

        const itemResult = await client.query(
            `
            INSERT INTO cart_items (cart_id, product_id, quantity)
            VALUES ($1, $2, $3)
            ON CONFLICT (cart_id, product_id)
            DO UPDATE SET
                quantity = cart_items.quantity + EXCLUDED.quantity,
                updated_at = CURRENT_TIMESTAMP
            RETURNING id, product_id, quantity
            `,
            [cartId, product_id, quantity]
        );

        await client.query(
            `
            UPDATE inventory
            SET reserved_stock = reserved_stock + $1,
                updated_at = CURRENT_TIMESTAMP
            WHERE product_id = $2
            `,
            [quantity, product_id]
        );

        await client.query("COMMIT");

        res.status(201).json({
            success: true,
            message: "Item added to cart",
            item: itemResult.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Error adding item to cart:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to add item to cart"
        });
    } finally {
        client.release();
    }
};


const updateCartItem = async (req, res) => {
    const client = await pool.connect();

    try {
        const { productId } = req.params;
        const { quantity } = req.body;

        if (!quantity || quantity <= 0) {
            return res.status(400).json({
                success: false,
                message: "A positive quantity is required"
            });
        }

        await client.query("BEGIN");

        const cartId = await getOrCreateCart(req.user.id);

        const currentItem = await client.query(
            `
            SELECT quantity
            FROM cart_items
            WHERE cart_id = $1 AND product_id = $2
            `,
            [cartId, productId]
        );

        if (currentItem.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Item not found in cart"
            });
        }

        const oldQuantity = currentItem.rows[0].quantity;
        const delta = quantity - oldQuantity;

        // Lock the inventory row before checking/changing it
        const invResult = await client.query(
            `
            SELECT stock, reserved_stock
            FROM inventory
            WHERE product_id = $1
            FOR UPDATE
            `,
            [productId]
        );

        const { stock, reserved_stock } = invResult.rows[0];
        const availableStock = stock - reserved_stock;

        if (delta > 0 && delta > availableStock) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                message: `Only ${availableStock} more unit(s) available`
            });
        }

        const result = await client.query(
            `
            UPDATE cart_items
            SET quantity = $1,
                updated_at = CURRENT_TIMESTAMP
            WHERE cart_id = $2 AND product_id = $3
            RETURNING id, product_id, quantity
            `,
            [quantity, cartId, productId]
        );

        await client.query(
            `
            UPDATE inventory
            SET reserved_stock = reserved_stock + $1,
                updated_at = CURRENT_TIMESTAMP
            WHERE product_id = $2
            `,
            [delta, productId]
        );

        await client.query("COMMIT");

        res.status(200).json({
            success: true,
            message: "Cart item updated",
            item: result.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Error updating cart item:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to update cart item"
        });
    } finally {
        client.release();
    }
};


const removeCartItem = async (req, res) => {
    const client = await pool.connect();

    try {
        const { productId } = req.params;

        await client.query("BEGIN");

        const cartId = await getOrCreateCart(req.user.id);

        const deleted = await client.query(
            `
            DELETE FROM cart_items
            WHERE cart_id = $1 AND product_id = $2
            RETURNING quantity
            `,
            [cartId, productId]
        );

        if (deleted.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Item not found in cart"
            });
        }

        const removedQuantity = deleted.rows[0].quantity;

        await client.query(
            `
            UPDATE inventory
            SET reserved_stock = reserved_stock - $1,
                updated_at = CURRENT_TIMESTAMP
            WHERE product_id = $2
            `,
            [removedQuantity, productId]
        );

        await client.query("COMMIT");

        res.status(200).json({
            success: true,
            message: "Item removed from cart"
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Error removing cart item:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to remove cart item"
        });
    } finally {
        client.release();
    }
};


module.exports = {
    getCart,
    addItemToCart,
    updateCartItem,
    removeCartItem
};