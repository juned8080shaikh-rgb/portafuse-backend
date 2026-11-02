const pool = require("../config/database");

const getInventory = async (req, res) => {
    try {
        const { productId } = req.params;

        const result = await pool.query(
            `
            SELECT
                product_id,
                stock,
                reserved_stock,
                (stock - reserved_stock) AS available_stock,
                updated_at
            FROM inventory
            WHERE product_id = $1
            `,
            [productId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "No inventory record for this product"
            });
        }

        res.status(200).json({
            success: true,
            inventory: result.rows[0]
        });

    } catch (error) {
        console.error("Error fetching inventory:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch inventory"
        });
    }
};


const updateStock = async (req, res) => {
    try {
        const { productId } = req.params;
        const { stock } = req.body;

        if (stock === undefined || stock < 0) {
            return res.status(400).json({
                success: false,
                message: "A non-negative stock value is required"
            });
        }

        const result = await pool.query(
            `
            UPDATE inventory
            SET stock = $1,
                updated_at = CURRENT_TIMESTAMP
            WHERE product_id = $2
            RETURNING product_id, stock, reserved_stock, (stock - reserved_stock) AS available_stock
            `,
            [stock, productId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "No inventory record for this product"
            });
        }

        res.status(200).json({
            success: true,
            message: "Stock updated",
            inventory: result.rows[0]
        });

    } catch (error) {
        console.error("Error updating stock:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to update stock"
        });
    }
};


module.exports = {
    getInventory,
    updateStock
};