const pool = require("../config/database");

const getAddresses = async (req, res) => {
    try {
        const result = await pool.query(
            `
            SELECT *
            FROM addresses
            WHERE user_id = $1
            ORDER BY is_default DESC, created_at DESC
            `,
            [req.user.id]
        );

        res.status(200).json({
            success: true,
            count: result.rows.length,
            addresses: result.rows
        });

    } catch (error) {
        console.error("Error fetching addresses:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch addresses"
        });
    }
};


const createAddress = async (req, res) => {
    const client = await pool.connect();

    try {
        const {
            full_name,
            phone,
            address_line1,
            address_line2,
            city,
            state,
            postal_code,
            country,
            is_default
        } = req.body;

        if (!full_name || !phone || !address_line1 || !city || !state || !postal_code) {
            return res.status(400).json({
                success: false,
                message: "full_name, phone, address_line1, city, state and postal_code are required"
            });
        }

        await client.query("BEGIN");

        // If this new address is marked default, un-default all the user's other addresses first
        if (is_default) {
            await client.query(
                "UPDATE addresses SET is_default = FALSE WHERE user_id = $1",
                [req.user.id]
            );
        }

        const result = await client.query(
            `
            INSERT INTO addresses
                (user_id, full_name, phone, address_line1, address_line2, city, state, postal_code, country, is_default)
            VALUES
                ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, 'India'), COALESCE($10, FALSE))
            RETURNING *
            `,
            [req.user.id, full_name, phone, address_line1, address_line2, city, state, postal_code, country, is_default]
        );

        await client.query("COMMIT");

        res.status(201).json({
            success: true,
            message: "Address added",
            address: result.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Error creating address:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to create address"
        });
    } finally {
        client.release();
    }
};


module.exports = {
    getAddresses,
    createAddress
};