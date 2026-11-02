const pool = require("../config/database");
const redis = require("../config/redis");

const invalidateProductCache = async (productId) => {
    try {
        await redis.del(`product:${productId}`);
    } catch (error) {
        console.error("Redis delete failed:", error.message);
    }
};

// Internal helper — recalculates and writes products.rating / review_count
const recalculateProductRating = async (client, productId) => {
    const statsResult = await client.query(
        `
        SELECT
            COALESCE(AVG(rating), 0) AS avg_rating,
            COUNT(*) AS total_reviews
        FROM reviews
        WHERE product_id = $1
        `,
        [productId]
    );

    const { avg_rating, total_reviews } = statsResult.rows[0];

    await client.query(
        `
        UPDATE products
        SET rating = $1,
            review_count = $2,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $3
        `,
        [parseFloat(avg_rating).toFixed(2), total_reviews, productId]
    );
};


const createReview = async (req, res) => {
    const client = await pool.connect();

    try {
        const { productId } = req.params;
        const { rating, title, comment } = req.body;

        if (!rating || rating < 1 || rating > 5) {
            return res.status(400).json({
                success: false,
                message: "rating is required and must be between 1 and 5"
            });
        }

        await client.query("BEGIN");

        // Verified-purchase check: user must have a PAID order containing this product
        const purchaseCheck = await client.query(
            `
            SELECT 1
            FROM order_items oi
            JOIN orders o ON oi.order_id = o.id
            WHERE oi.product_id = $1
              AND o.user_id = $2
              AND o.status = 'PAID'
            LIMIT 1
            `,
            [productId, req.user.id]
        );

        if (purchaseCheck.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                success: false,
                message: "You can only review products you have purchased"
            });
        }

        const result = await client.query(
            `
            INSERT INTO reviews (product_id, user_id, rating, title, comment)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING *
            `,
            [productId, req.user.id, rating, title, comment]
        );

        await recalculateProductRating(client, productId);

        await client.query("COMMIT");

        await invalidateProductCache(productId);

        res.status(201).json({
            success: true,
            message: "Review submitted",
            review: result.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Error creating review:", error.message);

        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "You have already reviewed this product"
            });
        }

        res.status(500).json({
            success: false,
            message: "Failed to submit review"
        });
    } finally {
        client.release();
    }
};


const getProductReviews = async (req, res) => {
    try {
        const { productId } = req.params;

        const result = await pool.query(
            `
            SELECT
                r.id,
                r.rating,
                r.title,
                r.comment,
                r.created_at,
                u.name AS reviewer_name
            FROM reviews r
            JOIN users u ON r.user_id = u.id
            WHERE r.product_id = $1
            ORDER BY r.created_at DESC
            `,
            [productId]
        );

        res.status(200).json({
            success: true,
            count: result.rows.length,
            reviews: result.rows
        });

    } catch (error) {
        console.error("Error fetching reviews:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch reviews"
        });
    }
};


const updateReview = async (req, res) => {
    const client = await pool.connect();

    try {
        const { id } = req.params;
        const { rating, title, comment } = req.body;

        if (rating !== undefined && (rating < 1 || rating > 5)) {
            return res.status(400).json({
                success: false,
                message: "rating must be between 1 and 5"
            });
        }

        await client.query("BEGIN");

        const result = await client.query(
            `
            UPDATE reviews
            SET rating = COALESCE($1, rating),
                title = COALESCE($2, title),
                comment = COALESCE($3, comment),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $4
              AND user_id = $5
            RETURNING *
            `,
            [rating, title, comment, id, req.user.id]
        );

        if (result.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Review not found"
            });
        }

        await recalculateProductRating(client, result.rows[0].product_id);

        await client.query("COMMIT");

        await invalidateProductCache(result.rows[0].product_id);

        res.status(200).json({
            success: true,
            message: "Review updated",
            review: result.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Error updating review:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to update review"
        });
    } finally {
        client.release();
    }
};


const deleteReview = async (req, res) => {
    const client = await pool.connect();

    try {
        const { id } = req.params;

        await client.query("BEGIN");

        const result = await client.query(
            `
            DELETE FROM reviews
            WHERE id = $1
              AND user_id = $2
            RETURNING product_id
            `,
            [id, req.user.id]
        );

        if (result.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Review not found"
            });
        }

        await recalculateProductRating(client, result.rows[0].product_id);

        await client.query("COMMIT");

        await invalidateProductCache(result.rows[0].product_id);

        res.status(200).json({
            success: true,
            message: "Review deleted"
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Error deleting review:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to delete review"
        });
    } finally {
        client.release();
    }
};


module.exports = {
    createReview,
    getProductReviews,
    updateReview,
    deleteReview
};