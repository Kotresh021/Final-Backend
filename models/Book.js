import mongoose from 'mongoose';

const bookSchema = new mongoose.Schema({
    // Core Identity
    isbn: { type: String, required: true, index: true },
    title: { type: String, required: true },
    author: { type: String, required: true },
    department: { type: String, required: true },

    // Metadata (New Fields Added)
    publisher: { type: String },
    category: { type: String },      // e.g. "Fiction", "Science"
    image: { type: String },         // URL for Book Cover
    price: { type: Number },
    ebookLink: { type: String, default: null },

    // Inventory Counts
    totalCopies: { type: Number, default: 0 },
    availableCopies: { type: Number, default: 0 },

    createdAt: { type: Date, default: Date.now },
});

export default mongoose.model('Book', bookSchema);