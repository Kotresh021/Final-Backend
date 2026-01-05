import express from 'express';
// Make sure these match the export names in your authController.js
import { login, forgotPassword, resetPassword } from '../controllers/authController.js';

const router = express.Router();

// ✅ Login Route
router.post('/login', login);

// ✅ Forgot Password (Request OTP)
router.post('/forgot-password', forgotPassword);

// ✅ Reset Password (Submit OTP & New Password)
// This MUST be .post() and MUST NOT have '/:token' at the end
router.post('/reset-password', resetPassword);

export default router;