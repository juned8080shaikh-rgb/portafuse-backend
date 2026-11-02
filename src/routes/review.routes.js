const express = require("express");

const {
    createReview,
    getProductReviews,
    updateReview,
    deleteReview
} = require("../controllers/review.controller");

const { protect } = require("../middleware/auth.middleware");

const router = express.Router();

router.get("/:productId", getProductReviews);
router.post("/:productId", protect, createReview);
router.put("/:id", protect, updateReview);
router.delete("/:id", protect, deleteReview);

module.exports = router;