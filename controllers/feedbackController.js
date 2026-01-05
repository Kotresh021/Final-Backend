import mongoose from 'mongoose';
import Feedback from '../models/Feedback.js';
import sendEmail from '../utils/sendEmail.js';

// @desc    Submit Feedback
export const submitFeedback = async (req, res) => {
  try {
    const { message } = req.body;
    const feedback = await Feedback.create({ user: req.user._id, message });
    res.status(201).json(feedback);
  } catch (error) { res.status(500).json({ message: 'Server Error' }); }
};

// @desc    Get All
export const getAllFeedbacks = async (req, res) => {
  try {
    const feedbacks = await Feedback.find().populate('user', 'name registerNumber email').populate('replyBy', 'name').sort({ createdAt: -1 });
    res.json(feedbacks);
  } catch (error) { res.status(500).json({ message: 'Server Error' }); }
};

// @desc    Get My Feedbacks
export const getMyFeedbacks = async (req, res) => {
  try {
    const feedbacks = await Feedback.find({ user: req.user._id }).populate('replyBy', 'name').sort({ createdAt: -1 });
    res.json(feedbacks);
  } catch (error) { res.status(500).json({ message: 'Server Error' }); }
};

// @desc    Reply to Feedback
export const replyFeedback = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const feedback = await Feedback.findById(req.params.id).populate('user').session(session);
    if (!feedback) throw new Error('Feedback not found');

    feedback.reply = req.body.reply;
    feedback.replyBy = req.user._id;
    feedback.isResolved = true;
    await feedback.save({ session });

    await session.commitTransaction();
    session.endSession();

    // --- MODERN EMAIL TEMPLATE ---
    if (process.env.ENABLE_EMAIL_SERVICE === 'true' && feedback.user && feedback.user.email) {
      const html = `
        <div style="font-family: 'Segoe UI', Arial, sans-serif; background-color: #f3f4f6; padding: 40px 20px;">
            <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.05);">
                <div style="background: #8e44ad; padding: 25px; text-align: center;">
                    <h1 style="color: white; margin: 0; font-size: 22px;">New Reply to your Request</h1>
                </div>
                <div style="padding: 30px; color: #333;">
                    <p>Hello <strong>${feedback.user.name}</strong>,</p>
                    <p>The library staff has responded to your recent query.</p>
                    
                    <div style="background: #f8f9fa; border-left: 4px solid #bdc3c7; padding: 15px; margin: 20px 0;">
                        <div style="font-size: 11px; font-weight: bold; color: #7f8c8d; text-transform: uppercase; margin-bottom: 5px;">Your Message</div>
                        <div style="color: #555; font-style: italic;">"${feedback.message}"</div>
                    </div>

                    <div style="background: #f4ecf7; border-left: 4px solid #8e44ad; padding: 15px; margin: 20px 0;">
                        <div style="font-size: 11px; font-weight: bold; color: #8e44ad; text-transform: uppercase; margin-bottom: 5px;">Staff Response</div>
                        <div style="color: #333; font-weight: 500;">"${feedback.reply}"</div>
                    </div>
                    
                    <p style="font-size: 13px; color: #666; margin-top: 25px;">If you have further questions, please visit the library.</p>
                </div>
                <div style="background: #f9fafb; padding: 15px; text-align: center; font-size: 12px; color: #9ca3af; border-top: 1px solid #eee;">
                    &copy; ${new Date().getFullYear()} GPTK Library System
                </div>
            </div>
        </div>
      `;
      sendEmail({ email: feedback.user.email, subject: 'Library Staff Replied to your Request', html }).catch(console.error);
    }

    res.json({ message: 'Reply sent successfully', feedback });

  } catch (error) {
    await session.abortTransaction();
    session.endSession();
    res.status(500).json({ message: error.message });
  }
};

// @desc    Delete Feedbacks
export const deleteFeedbacks = async (req, res) => {
  const { type, ids, startDate, endDate } = req.body;
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    let query = {};
    if (type === 'select') query = { _id: { $in: ids } };
    else if (type === 'lastMonth') { const d = new Date(); d.setMonth(d.getMonth() - 1); query = { createdAt: { $lt: d } }; }
    else if (type === 'range') { query = { createdAt: { $gte: new Date(startDate), $lte: new Date(endDate) } }; }

    const result = await Feedback.deleteMany(query, { session });
    await session.commitTransaction();
    session.endSession();
    res.json({ message: `Deleted ${result.deletedCount} feedbacks.` });
  } catch (error) {
    await session.abortTransaction();
    session.endSession();
    res.status(500).json({ message: error.message });
  }
};