import nodemailer from 'nodemailer';

const sendEmail = async (options) => {
    // 1. Check Toggle (Hosted vs Local)
    if (process.env.ENABLE_EMAIL_SERVICE !== 'true') {
        console.log("Email Service Disabled: Skipping email to " + options.email);
        return;
    }

    // 2. Create Transporter
    const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_PASS
        }
    });

    // 3. Define Email Options (Ensure both Text and HTML exist)
    const mailOptions = {
        from: '"GPTK Library" <noreply@library.com>',
        to: options.email,
        subject: options.subject,
        text: options.message, // Plain text fallback (Crucial for "Empty" fix)
        html: options.html || options.message // Use HTML if provided, else text
    };

    // 4. Send
    try {
        await transporter.sendMail(mailOptions);
        console.log(`📧 Email sent to ${options.email}`);
    } catch (error) {
        console.error("❌ Email Send Failed:", error.message);
        // We do NOT throw error here to prevent crashing the main transaction
    }
};

export default sendEmail;