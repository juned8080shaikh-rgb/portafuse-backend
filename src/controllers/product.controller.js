const pool = require("../config/database");

const redis = require("../config/redis");

const PRODUCT_CACHE_TTL_SECONDS = 300;

const invalidateProductCache = async (id) => {
    try {
        await redis.del(`product:${id}`);
    } catch (error) {
        console.error("Redis delete failed:", error.message);
    }
};

const getProducts = async (req, res) => {
    try {
        const {
            search,
            category,
            minPrice,
            maxPrice,
            page,
            limit,
            sort
        } = req.query;

        const cacheKey = `products:list:${req.originalUrl}`;

        try {
            const cached = await redis.get(cacheKey);

            if (cached) {
                console.log(`CACHE HIT ${cacheKey}`);

                return res.status(200).json(JSON.parse(cached));
            }
        } catch (error) {
            console.error("Redis read failed:", error.message);
        }

        console.log(`CACHE MISS ${cacheKey}`);

        const conditions = [
            "p.is_active = TRUE"
        ];

        const values = [];

        if (search) {
            values.push(`%${search}%`);

            conditions.push(`
                (
                    p.name ILIKE $${values.length}
                    OR p.description ILIKE $${values.length}
                    OR p.brand ILIKE $${values.length}
                )
            `);
        }

        if (category) {
            values.push(category);

            conditions.push(`c.slug = $${values.length}`);
        }

        if (minPrice) {
            values.push(minPrice);

            conditions.push(`p.price >= $${values.length}`);
        }

        if (maxPrice) {
            values.push(maxPrice);

            conditions.push(`p.price <= $${values.length}`);
        }

        const sortOptions = {
            price_asc: "p.price ASC",
            price_desc: "p.price DESC",
            rating_desc: "p.rating DESC",
            newest: "p.created_at DESC"
        };

        const selectedSort = Object.prototype.hasOwnProperty.call(sortOptions, sort)
            ? sortOptions[sort]
            : sortOptions.newest;

        const orderBy = `${selectedSort}, p.id DESC`;

        const currentPage = Math.max(parseInt(page) || 1, 1);
        const pageSize = Math.min(
            Math.max(parseInt(limit, 10) || 10, 1),
            50
        );
        const offset = (currentPage - 1) * pageSize;

        const countQuery = `
            SELECT COUNT(*) AS total
            FROM products p
            JOIN categories c
                ON p.category_id = c.id
            WHERE ${conditions.join(" AND ")}
        `;

        const countResult = await pool.query(countQuery, values);

        const totalProducts = parseInt(countResult.rows[0].total);
        const totalPages = Math.ceil(totalProducts / pageSize);

        values.push(pageSize);
        const limitParam = values.length;

        values.push(offset);
        const offsetParam = values.length;

        const query = `
            SELECT
                p.id,
                p.name,
                p.slug,
                p.description,
                p.brand,
                p.sku,
                p.price,
                p.original_price,
                p.discount_percentage,
                p.image_url,
                p.rating,
                p.review_count,
                p.is_active,
                c.name AS category_name,
                c.slug AS category_slug
            FROM products p
            JOIN categories c
                ON p.category_id = c.id
            WHERE ${conditions.join(" AND ")}
            ORDER BY ${orderBy}
            LIMIT $${limitParam}
            OFFSET $${offsetParam}
        `;

        const result = await pool.query(query, values);

        const responseData = {
            success: true,
            count: result.rows.length,
            pagination: {
                currentPage,
                pageSize,
                totalProducts,
                totalPages
            },
            products: result.rows
        };

        try {
            await redis.set(
                cacheKey,
                JSON.stringify(responseData),
                "EX",
                60
            );

            console.log(`CACHE SET ${cacheKey}`);
        } catch (error) {
            console.error("Redis write failed:", error.message);
        }

        res.status(200).json(responseData);

    } catch (error) {
        console.error("Error fetching products:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch products"
        });
    }
};



const getProductById = async (req, res) => {
    try {
        const { id } = req.params;
        const cacheKey = `product:${id}`;

        let product = null;

        try {
            const cached = await redis.get(cacheKey);
            if (cached) {
                product = JSON.parse(cached);
                console.log(`CACHE HIT ${cacheKey}`);
            }
        } catch (error) {
            console.error("Redis read failed:", error.message);
        }

        if (!product) {
            console.log(`CACHE MISS ${cacheKey}`);

            const result = await pool.query(
                `
                SELECT
                    p.id,
                    p.name,
                    p.slug,
                    p.description,
                    p.brand,
                    p.sku,
                    p.price,
                    p.original_price,
                    p.discount_percentage,
                    p.image_url,
                    p.rating,
                    p.review_count,
                    p.is_active,
                    c.id AS category_id,
                    c.name AS category_name,
                    c.slug AS category_slug
                FROM products p
                JOIN categories c
                    ON p.category_id = c.id
                WHERE p.id = $1
                  AND p.is_active = TRUE
                `,
                [id]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Product not found"
                });
            }

             await invalidateProductCache(id);

            product = result.rows[0];

            try {
                await redis.set(
                    cacheKey,
                    JSON.stringify(product),
                    "EX",
                    PRODUCT_CACHE_TTL_SECONDS
                );
            } catch (error) {
                console.error("Redis write failed:", error.message);
            }
        }

        const stockResult = await pool.query(
            `
            SELECT
                stock,
                reserved_stock,
                (stock - reserved_stock) AS available_stock
            FROM inventory
            WHERE product_id = $1
            `,
            [id]
        );

        const inventory = stockResult.rows[0] || {
            stock: null,
            reserved_stock: null,
            available_stock: null
        };

        res.status(200).json({
            success: true,
            product: { ...product, ...inventory }
        });

    } catch (error) {
        console.error("Error fetching product:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch product"
        });
    }
};


const createProduct = async (req, res) => {
    try {
        const {
            name,
            slug,
            description,
            brand,
            sku,
            price,
            original_price,
            category_id,
            image_url
        } = req.body;

        if (!name || !slug || !sku || !price || !category_id) {
            return res.status(400).json({
                success: false,
                message: "name, slug, sku, price and category_id are required"
            });
        }

        const result = await pool.query(
            `
            INSERT INTO products
                (name, slug, description, brand, sku, price, original_price, category_id, image_url)
            VALUES
                ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            RETURNING *
            `,
            [name, slug, description, brand, sku, price, original_price, category_id, image_url]
        );

        res.status(201).json({
            success: true,
            message: "Product created successfully",
            product: result.rows[0]
        });

    } catch (error) {
        console.error("Error creating product:", error.message);

        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "A product with this slug or SKU already exists"
            });
        }

        res.status(500).json({
            success: false,
            message: "Failed to create product"
        });
    }
};


const updateProduct = async (req, res) => {
    try {
        const { id } = req.params;

        const {
            name,
            slug,
            description,
            brand,
            sku,
            price,
            original_price,
            category_id,
            image_url,
            is_active
        } = req.body;

        const result = await pool.query(
            `
            UPDATE products
            SET
                name = COALESCE($1, name),
                slug = COALESCE($2, slug),
                description = COALESCE($3, description),
                brand = COALESCE($4, brand),
                sku = COALESCE($5, sku),
                price = COALESCE($6, price),
                original_price = COALESCE($7, original_price),
                category_id = COALESCE($8, category_id),
                image_url = COALESCE($9, image_url),
                is_active = COALESCE($10, is_active),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $11
            RETURNING *
            `,
            [name, slug, description, brand, sku, price, original_price, category_id, image_url, is_active, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Product not found"
            });
        }

        await invalidateProductCache(id);

        res.status(200).json({
            success: true,
            message: "Product updated successfully",
            product: result.rows[0]
        });

    } catch (error) {
        console.error("Error updating product:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to update product"
        });
    }
};


const deleteProduct = async (req, res) => {
    try {
        const { id } = req.params;

        const result = await pool.query(
            `
            UPDATE products
            SET is_active = FALSE,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $1
            RETURNING id, name, is_active
            `,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Product not found"
            });
        }

        await invalidateProductCache(id);

        res.status(200).json({
            success: true,
            message: "Product deactivated successfully",
            product: result.rows[0]
        });

    } catch (error) {
        console.error("Error deleting product:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to delete product"
        });
    }
};

const uploadProductImage = async (req, res) => {
    try {
        const { id } = req.params;

        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "No image file provided"
            });
        }

        const imageUrl = req.file.location;

        const result = await pool.query(
            `
            UPDATE products
            SET image_url = $1,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $2
            RETURNING id, name, image_url
            `,
            [imageUrl, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Product not found"
            });
        }

        await invalidateProductCache(id);

        res.status(200).json({
            success: true,
            message: "Image uploaded successfully",
            product: result.rows[0]
        });

    } catch (error) {
        console.error("Error uploading product image:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to upload image"
        });
    }
};

module.exports = {
    getProducts,
    getProductById,
    createProduct,
    updateProduct,
    deleteProduct,
    uploadProductImage
};

/*const pool = require("../config/database");

const getProducts = async (req, res) => {
    try {
        const {
            search,
            category,
            minPrice,
            maxPrice
        } = req.query;

        const conditions = [
            "p.is_active = TRUE"
        ];

        const values = [];

        if (search) {
            values.push(`%${search}%`);

            conditions.push(`
                (
                    p.name ILIKE $${values.length}
                    OR p.description ILIKE $${values.length}
                    OR p.brand ILIKE $${values.length}
                )
            `);
        }

        if (category) {
            values.push(category);

            conditions.push(`
                c.slug = $${values.length}
            `);
        }

        if (minPrice) {
            values.push(minPrice);

            conditions.push(`
                p.price >= $${values.length}
            `);
        }

        if (maxPrice) {
            values.push(maxPrice);

            conditions.push(`
                p.price <= $${values.length}
            `);
        }

        const query = `
            SELECT
                p.id,
                p.name,
                p.slug,
                p.description,
                p.brand,
                p.sku,
                p.price,
                p.original_price,
                p.discount_percentage,
                p.image_url,
                p.rating,
                p.review_count,
                p.is_active,
                c.name AS category_name,
                c.slug AS category_slug
            FROM products p
            JOIN categories c
                ON p.category_id = c.id
            WHERE ${conditions.join(" AND ")}
            ORDER BY p.created_at DESC
        `;

        const result = await pool.query(query, values);

        res.status(200).json({
            success: true,
            count: result.rows.length,
            products: result.rows
        });

    } catch (error) {
        console.error("Error fetching products:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch products"
        });
    }
};


const getProductById = async (req, res) => {
    try {
        const { id } = req.params;

        const result = await pool.query(
            `
            SELECT
                p.id,
                p.name,
                p.slug,
                p.description,
                p.brand,
                p.sku,
                p.price,
                p.original_price,
                p.discount_percentage,
                p.image_url,
                p.rating,
                p.review_count,
                p.is_active,
                c.id AS category_id,
                c.name AS category_name,
                c.slug AS category_slug,
                i.stock,
                i.reserved_stock,
                (i.stock - i.reserved_stock) AS available_stock
            FROM products p
            JOIN categories c
                ON p.category_id = c.id
            LEFT JOIN inventory i
                ON p.id = i.product_id
            WHERE p.id = $1
              AND p.is_active = TRUE
            `,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Product not found"
            });
        }

        res.status(200).json({
            success: true,
            product: result.rows[0]
        });

    } catch (error) {
        console.error("Error fetching product:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to fetch product"
        });
    }
};


module.exports = {
    getProducts,
    getProductById
};*/