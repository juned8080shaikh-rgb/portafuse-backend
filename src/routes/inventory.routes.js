const express = require("express");

const {
    getInventory,
    updateStock
} = require("../controllers/inventory.controller");

const { protect, adminOnly } = require("../middleware/auth.middleware");

const router = express.Router();

// Admin-only — customers never see raw stock numbers directly
router.get("/:productId", protect, adminOnly, getInventory);
router.put("/:productId", protect, adminOnly, updateStock);

module.exports = router;