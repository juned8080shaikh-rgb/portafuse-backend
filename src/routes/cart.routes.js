const express = require("express");

const {
    getCart,
    addItemToCart,
    updateCartItem,
    removeCartItem
} = require("../controllers/cart.controller");

const { protect } = require("../middleware/auth.middleware");

const router = express.Router();

// Every cart route requires a logged-in user — no adminOnly needed here,
// any authenticated user manages their OWN cart only.
router.get("/", protect, getCart);
router.post("/items", protect, addItemToCart);
router.put("/items/:productId", protect, updateCartItem);
router.delete("/items/:productId", protect, removeCartItem);

module.exports = router;