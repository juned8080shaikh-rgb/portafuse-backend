const express = require("express");

const {
    getAddresses,
    createAddress
} = require("../controllers/address.controller");

const { protect } = require("../middleware/auth.middleware");

const router = express.Router();

router.get("/", protect, getAddresses);
router.post("/", protect, createAddress);

module.exports = router;