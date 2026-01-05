import mongoose from 'mongoose';
import Transaction from '../models/Transaction.js';
import User from '../models/User.js';
import Book from '../models/Book.js';
import BookCopy from '../models/BookCopy.js';
import SystemConfig from '../models/SystemConfig.js';
import { logAudit } from './auditController.js';
import sendEmail from '../utils/sendEmail.js';

// --- EMAIL TEMPLATE HELPER (Consistent Styling) ---
const generateEmailHtml = (title, content, color = '#4361ee') => `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; background-color: #f3f4f6; padding: 40px 20px;">
        <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.05);">
            <div style="background: ${color}; padding: 25px; text-align: center;">
                <h1 style="color: white; margin: 0; font-size: 22px;">${title}</h1>
            </div>
            <div style="padding: 30px; color: #333; line-height: 1.6;">
                ${content}
            </div>
            <div style="background: #f9fafb; padding: 15px; text-align: center; font-size: 12px; color: #9ca3af; border-top: 1px solid #eee;">
                &copy; ${new Date().getFullYear()} Government Polytechnic, Kampli • Library System
            </div>
        </div>
    </div>
`;

// @desc    Issue a Book (ACID + Email)
export const issueBook = async (req, res) => {
    const { studentId, isbn, copyId } = req.body;
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        let config = await SystemConfig.findOne().session(session);
        if (!config) { config = await SystemConfig.create([{}], { session }); config = config[0]; }

        const student = await User.findById(studentId).session(session);
        if (!student || !student.isActive) throw new Error('Student invalid or blocked');

        const activeCount = await Transaction.countDocuments({ student: student._id, status: 'Issued' }).session(session);
        if (activeCount >= config.maxBooksPerStudent) throw new Error(`Limit reached (${config.maxBooksPerStudent} books max)`);

        let targetCopy;
        if (copyId) {
            targetCopy = await BookCopy.findOneAndUpdate(
                { copyNumber: copyId, status: 'Available' },
                { status: 'Issued' },
                { new: true, session }
            );
            if (!targetCopy) throw new Error('Copy unavailable');
        } else {
            const book = await Book.findOne({ isbn }).session(session);
            if (!book) throw new Error('ISBN not found');
            targetCopy = await BookCopy.findOneAndUpdate(
                { book: book._id, status: 'Available' },
                { status: 'Issued' },
                { new: true, session }
            );
            if (!targetCopy) throw new Error('No copies available');
        }

        await Book.findByIdAndUpdate(targetCopy.book, { $inc: { availableCopies: -1 } }, { session });

        const dueDate = new Date();
        dueDate.setDate(dueDate.getDate() + config.issueDaysLimit);

        const transaction = await Transaction.create([{
            student: student._id, book: targetCopy.book, copyId: targetCopy.copyNumber,
            dueDate, status: 'Issued', isFinePaid: false
        }], { session });

        await session.commitTransaction();
        session.endSession();

        // ✅ EMAIL 1: ISSUE CONFIRMATION
        if (student.email) {
            const bookInfo = await Book.findById(targetCopy.book);
            const html = generateEmailHtml('Book Issued', `
                <p>Hi <strong>${student.name}</strong>,</p>
                <p>You have successfully borrowed a book.</p>
                <div style="background: #f8f9fa; border-left: 4px solid #4361ee; padding: 15px; margin: 20px 0;">
                    <strong>📘 Book:</strong> ${bookInfo.title}<br>
                    <strong>📅 Due Date:</strong> ${dueDate.toLocaleDateString('en-IN')}<br>
                    <strong>🆔 Copy ID:</strong> ${targetCopy.copyNumber}
                </div>
                <p style="font-size: 13px; color: #666;">Please return on time to avoid fines.</p>
            `);
            sendEmail({
                email: student.email,
                subject: `Book Issued: ${bookInfo.title}`,
                message: `You borrowed ${bookInfo.title}. Due: ${dueDate.toLocaleDateString()}`,
                html
            });
        }

        res.status(201).json({ message: 'Issued', copy: targetCopy.copyNumber, transaction: transaction[0] });

    } catch (error) {
        await session.abortTransaction();
        session.endSession();
        res.status(400).json({ message: error.message });
    }
};

// @desc    Return Book (Split Logic: Fine Alert vs Success)
export const returnBook = async (req, res) => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const { copyId } = req.body;
        let config = await SystemConfig.findOne().session(session);
        if (!config) { config = await SystemConfig.create([{}], { session }); config = config[0]; }

        const transaction = await Transaction.findOne({ copyId, status: 'Issued' }).populate('student book').session(session);
        if (!transaction) throw new Error('No active issue found');

        const today = new Date();
        const dueDate = new Date(transaction.dueDate);
        let fine = 0;

        today.setHours(0, 0, 0, 0); dueDate.setHours(0, 0, 0, 0);

        if (today > dueDate) {
            const diffTime = Math.abs(today - dueDate);
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            fine = diffDays * config.finePerDay;
        }

        transaction.returnDate = new Date();
        transaction.status = 'Returned';
        transaction.fine = fine;
        transaction.isFinePaid = (fine === 0);
        await transaction.save({ session });

        await BookCopy.findOneAndUpdate({ copyNumber: copyId }, { status: 'Available' }, { session });
        await Book.findByIdAndUpdate(transaction.book._id, { $inc: { availableCopies: 1 } }, { session });

        await session.commitTransaction();
        session.endSession();

        // ✅ EMAIL LOGIC
        if (transaction.student.email) {
            if (fine > 0) {
                // 🔴 EMAIL 2: FINE CALCULATION (Not a Receipt)
                const html = generateEmailHtml('Fine Calculation Alert', `
                    <p>Hi <strong>${transaction.student.name}</strong>,</p>
                    <p>You have returned <strong>${transaction.book.title}</strong> late.</p>
                    <div style="background: #fef2f2; border-left: 4px solid #ef4444; padding: 15px; margin: 20px 0; color: #991b1b;">
                        <strong>⚠️ Fine Due:</strong> ₹${fine}<br>
                        <small>Calculation: ${config.finePerDay} per day overdue.</small>
                    </div>
                    <p>Please visit the Circulation Desk to pay the fine. You will receive a receipt after payment.</p>
                `, '#ef4444');

                sendEmail({
                    email: transaction.student.email,
                    subject: `Fine Alert: ₹${fine} Due`,
                    message: `Book Returned: ${transaction.book.title}. Fine Due: ₹${fine}`,
                    html
                });
            } else {
                // 🟢 EMAIL 3: SUCCESSFUL RETURN (No Fine)
                const html = generateEmailHtml('Book Returned', `
                    <p>Hi <strong>${transaction.student.name}</strong>,</p>
                    <p>We have received <strong>${transaction.book.title}</strong>.</p>
                    <div style="background: #ecfdf5; border-left: 4px solid #10b981; padding: 15px; margin: 20px 0; color: #065f46;">
                        <strong>✅ Status:</strong> Returned on Time<br>
                        <strong>₹ Fine:</strong> 0.00
                    </div>
                    <p>Thank you for using the library!</p>
                `, '#10b981');

                sendEmail({
                    email: transaction.student.email,
                    subject: `Returned: ${transaction.book.title}`,
                    message: `Successfully returned ${transaction.book.title}. No dues.`,
                    html
                });
            }
        }

        res.json({ message: 'Returned', fine, student: transaction.student.name });

    } catch (error) {
        await session.abortTransaction();
        session.endSession();
        res.status(400).json({ message: error.message });
    }
};

// @desc    Pay Fine (Sends Receipt)
export const collectFine = async (req, res) => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const transaction = await Transaction.findById(req.params.id).populate('student book').session(session);
        if (!transaction || transaction.isFinePaid) throw new Error('Invalid transaction or already paid');

        transaction.isFinePaid = true;
        transaction.paymentDate = new Date();
        await transaction.save({ session });

        await session.commitTransaction();
        session.endSession();

        // ✅ EMAIL 4: PAYMENT RECEIPT
        if (transaction.student.email) {
            const html = generateEmailHtml('Payment Receipt', `
                <p>Hi <strong>${transaction.student.name}</strong>,</p>
                <p>This email confirms that we have received your fine payment.</p>
                
                <div style="text-align: center; margin: 30px 0;">
                    <div style="font-size: 14px; color: #666; margin-bottom: 5px;">AMOUNT PAID</div>
                    <div style="font-size: 36px; color: #27ae60; font-weight: bold;">₹${transaction.fine}</div>
                    <div style="background: #eafaf1; color: #27ae60; display: inline-block; padding: 5px 15px; border-radius: 20px; font-weight: bold; margin-top: 10px; font-size: 12px;">PAID</div>
                </div>

                <div style="background: #f8f9fa; padding: 15px; font-size: 14px; color: #555;">
                    <strong>Book:</strong> ${transaction.book.title}<br>
                    <strong>Transaction ID:</strong> #${transaction._id.toString().slice(-8).toUpperCase()}<br>
                    <strong>Date:</strong> ${new Date().toLocaleDateString('en-IN')}
                </div>
            `, '#27ae60');

            sendEmail({
                email: transaction.student.email,
                subject: `Receipt: Payment of ₹${transaction.fine}`,
                message: `Payment Received: ₹${transaction.fine} for ${transaction.book.title}`,
                html
            });
        }

        res.json({ message: 'Fine Collected' });

    } catch (error) {
        await session.abortTransaction();
        session.endSession();
        res.status(400).json({ message: error.message });
    }
};

// ... (Keep existing read-only functions below this line: getDashboardStats, getHistory, etc. exactly as they were)
export const getDashboardStats = async (req, res) => {
    try {
        const totalBooks = await Book.countDocuments();
        const totalStudents = await User.countDocuments({ role: 'student', isActive: true });
        const activeIssues = await Transaction.countDocuments({ status: 'Issued' });

        // 1. Calculate Collected Fines (Revenue) - isFinePaid: TRUE
        const collectedAgg = await Transaction.aggregate([
            { $match: { isFinePaid: true, fine: { $gt: 0 } } },
            { $group: { _id: null, total: { $sum: "$fine" } } }
        ]);
        const totalCollected = collectedAgg.length > 0 ? collectedAgg[0].total : 0;

        // 2. Calculate Pending Fines (Due) - isFinePaid: FALSE
        const pendingAgg = await Transaction.aggregate([
            { $match: { isFinePaid: false, fine: { $gt: 0 } } },
            { $group: { _id: null, total: { $sum: "$fine" } } }
        ]);
        const totalPending = pendingAgg.length > 0 ? pendingAgg[0].total : 0;

        // Use whichever one you want to show, or sum them up
        const totalFine = totalCollected; // Or totalPending, or (totalCollected + totalPending)

        const recentActivity = await Transaction.find().sort({ updatedAt: -1 }).limit(5).populate('student', 'name').populate('book', 'title');

        const deptStats = await Transaction.aggregate([
            { $lookup: { from: 'users', localField: 'student', foreignField: '_id', as: 'studentInfo' } },
            { $unwind: '$studentInfo' },
            { $group: { _id: '$studentInfo.department', count: { $sum: 1 } } }
        ]);

        const deptActivity = { labels: deptStats.map(d => d._id || 'Unknown'), data: deptStats.map(d => d.count) };

        // Send both values so frontend can choose
        res.json({
            totalBooks,
            totalStudents,
            activeIssues,
            totalFine, // Currently set to Collected
            totalCollected,
            totalPending,
            recentActivity,
            deptActivity
        });

    } catch (error) { res.status(500).json({ message: error.message }); }
};

export const getHistory = async (req, res) => {
    try {
        const history = await Transaction.find().populate('student', 'name registerNumber department').populate('book', 'title').sort({ issueDate: -1 });
        res.json(history);
    } catch (error) { res.status(500).json({ message: error.message }); }
};

export const getUnpaidFines = async (req, res) => {
    try {
        const fines = await Transaction.find({ fine: { $gt: 0 }, isFinePaid: false }).populate('student', 'name registerNumber email').populate('book', 'title').sort({ dueDate: 1 });
        res.json(fines);
    } catch (error) { res.status(500).json({ message: error.message }); }
};

export const editFine = async (req, res) => {
    const { amount, reason } = req.body;
    try {
        const transaction = await Transaction.findById(req.params.id);
        if (!transaction) return res.status(404).json({ message: 'Transaction not found' });
        transaction.fine = amount;
        transaction.fineReason = reason || 'Manual Override';
        if (amount === 0) transaction.isFinePaid = true;
        await transaction.save();
        if (req.user) logAudit(req.user._id, 'FINE_EDIT', `Changed fine to ₹${amount} for tx ${transaction._id}`);
        res.json({ message: 'Fine Updated', transaction });
    } catch (error) { res.status(500).json({ message: error.message }); }
};

export const getStudentIssues = async (req, res) => {
    try {
        const transactions = await Transaction.find({ student: req.user._id }).populate('book', 'title author').sort({ createdAt: -1 });
        res.json(transactions);
    } catch (error) { res.status(500).json({ message: error.message }); }
};

export const deleteHistory = async (req, res) => {
    const { type, ids, startDate, endDate } = req.body;
    try {
        let query = { status: 'Returned' };
        if (type === 'select') query._id = { $in: ids };
        else if (type === 'lastYear') { const d = new Date(); d.setFullYear(d.getFullYear() - 1); query.issueDate = { $lt: d }; }
        else if (type === 'range') { query.issueDate = { $gte: new Date(startDate), $lte: new Date(endDate) }; }
        const result = await Transaction.deleteMany(query);
        res.json({ message: `Deleted ${result.deletedCount} history records.` });
    } catch (error) { res.status(500).json({ message: error.message }); }
};