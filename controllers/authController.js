import crypto from 'crypto';
import mongoose from 'mongoose';
import User from '../models/User.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import sendEmail from '../utils/sendEmail.js';
import { logAudit } from './auditController.js';

const generateToken = (id) => {
    return jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '30d' });
};

// @desc    Auth User & Get Token
// @route   POST /api/auth/login
export const login = async (req, res) => {
    const { identifier, password } = req.body;

    try {
        const user = await User.findOne({
            $or: [{ email: identifier }, { registerNumber: identifier }]
        });

        if (user && (await bcrypt.compare(password, user.password))) {
            if (!user.isActive) return res.status(401).json({ message: 'Account is blocked. Contact Admin.' });

            await logAudit(user._id, 'LOGIN', `User ${user.name} logged in`);

            res.json({
                _id: user._id,
                name: user.name,
                email: user.email,
                registerNumber: user.registerNumber,
                department: user.department,
                role: user.role,
                token: generateToken(user._id),
            });
        } else {
            res.status(401).json({ message: 'Invalid Register Number/Email or Password' });
        }
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Forgot Password (ACID + Toggle)
// @route   POST /api/auth/forgot-password
export const forgotPassword = async (req, res) => {
    if (process.env.ENABLE_EMAIL_SERVICE !== 'true') {
        return res.status(503).json({
            message: 'Email service is disabled. Please contact the Librarian to reset your password.'
        });
    }

    const { identifier } = req.body;
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const user = await User.findOne({
            $or: [{ email: identifier }, { registerNumber: identifier }]
        }).session(session);

        if (!user) throw new Error('User not found');
        if (!user.email) throw new Error('No email attached to this account.');

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        user.resetPasswordOtp = otp;
        user.resetPasswordExpires = Date.now() + 10 * 60 * 1000;

        await user.save({ session });
        await session.commitTransaction();
        session.endSession();

        // --- MODERN EMAIL TEMPLATE ---
        const otpHtml = `
            <div style="background-color: #f3f4f6; padding: 40px 20px; font-family: 'Segoe UI', Arial, sans-serif;">
                <div style="max-width: 500px; margin: 0 auto; background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.05);">
                    <div style="background: #4361ee; padding: 30px; text-align: center;">
                        <h1 style="color: white; margin: 0; font-size: 24px;">Password Reset</h1>
                    </div>
                    <div style="padding: 30px; color: #333; text-align: center;">
                        <p style="font-size: 16px; color: #555; margin-bottom: 25px;">You requested a password reset. Use the code below to complete the process.</p>
                        
                        <div style="background: #f8f9fa; border: 2px dashed #4361ee; border-radius: 8px; padding: 20px; margin: 0 auto 25px auto; width: fit-content;">
                            <span style="font-size: 32px; font-weight: 700; letter-spacing: 5px; color: #4361ee;">${otp}</span>
                        </div>

                        <p style="font-size: 14px; color: #888;">This code expires in 10 minutes.</p>
                    </div>
                    <div style="background: #f9fafb; padding: 15px; text-align: center; font-size: 12px; color: #9ca3af; border-top: 1px solid #eee;">
                        &copy; ${new Date().getFullYear()} GPTK Library System
                    </div>
                </div>
            </div>
        `;

        try {
            await sendEmail({
                email: user.email,
                subject: 'Your Security Code - GPTK Library',
                message: `Your OTP is ${otp}`,
                html: otpHtml
            });
            res.json({ message: `OTP sent to ${user.email}` });
        } catch (emailError) {
            user.resetPasswordOtp = undefined;
            user.resetPasswordExpires = undefined;
            await user.save();
            throw new Error('Email failed to send.');
        }

    } catch (error) {
        if (session.inTransaction()) {
            await session.abortTransaction();
            session.endSession();
        }
        res.status(error.message.includes('Email') ? 500 : 404).json({ message: error.message });
    }
};

// @desc    Reset Password
// @route   POST /api/auth/reset-password
export const resetPassword = async (req, res) => {
    // 1. Sanitize Inputs (Trim spaces)
    const identifier = req.body.identifier?.trim();
    const otp = req.body.otp?.trim();
    const newPassword = req.body.newPassword;

    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        // 2. Find User (Exact Match on ID + OTP + Time)
        const user = await User.findOne({
            $or: [{ email: identifier }, { registerNumber: identifier }],
            resetPasswordOtp: otp,
            resetPasswordExpires: { $gt: Date.now() }
        }).session(session);

        if (!user) throw new Error('Invalid or Expired OTP');

        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(newPassword, salt);
        user.resetPasswordOtp = undefined;
        user.resetPasswordExpires = undefined;
        user.isFirstLogin = false;

        await user.save({ session });
        await session.commitTransaction();
        session.endSession();

        res.json({ message: 'Password Reset Successful! Please Login.' });

    } catch (error) {
        await session.abortTransaction();
        session.endSession();
        res.status(400).json({ message: error.message });
    }
};