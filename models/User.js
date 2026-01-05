import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
    name: { type: String, required: true },
    registerNumber: { type: String, unique: true, sparse: true },
    email: { type: String, required: true, unique: true },
    phone: { type: String },
    address: { type: String },
    password: { type: String, required: true },
    role: { type: String, enum: ['student', 'admin', 'staff'], default: 'student' },
    dob: { type: Date },
    department: { type: String },
    semester: { type: String },
    isFirstLogin: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true },
    resetPasswordOtp: { type: String },
    resetPasswordExpires: { type: Date },
    createdAt: { type: Date, default: Date.now }
}, { timestamps: true });

// --- PERFORMANCE INDEXES ---
userSchema.index({ role: 1 }); // Optimize "Get Students"
userSchema.index({ email: 1 }); // Optimize Login
userSchema.index({ registerNumber: 1 }); // Optimize Search
// Add this method inside your User Schema
userSchema.methods.getResetPasswordToken = function () {
    const resetToken = crypto.randomBytes(20).toString('hex');

    // Hash token and set to resetPasswordToken field
    this.resetPasswordToken = crypto
        .createHash('sha256')
        .update(resetToken)
        .digest('hex');

    // Set expire (10 minutes)
    this.resetPasswordExpire = Date.now() + 10 * 60 * 1000;

    return resetToken;
};
export default mongoose.model('User', userSchema);