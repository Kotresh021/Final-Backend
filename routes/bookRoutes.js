import express from 'express';
import {
    createBook,
    getBooks,
    updateBook,
    deleteBook,
    bulkDeleteBooks,
    getBookCopies,      // <--- This was missing in your import
    addCopies,
    deleteCopy,
    updateCopyStatus,
    bulkImportBooksJSON,
    uploadBookCSV
} from '../controllers/bookController.js';
import { protect, authorize } from '../middleware/authMiddleware.js';
import multer from 'multer';

const router = express.Router();
const upload = multer({ dest: 'uploads/' });

// --- PUBLIC/READ ROUTES ---
router.get('/', protect, getBooks);

// --- ADMIN / STAFF ROUTES ---
router.post('/', protect, authorize('admin', 'staff'), createBook);
router.put('/:id', protect, authorize('admin', 'staff'), updateBook);
router.delete('/:id', protect, authorize('admin'), deleteBook);
router.post('/bulk-delete', protect, authorize('admin'), bulkDeleteBooks);

// --- COPY MANAGEMENT ---
// This was the line causing the error
router.get('/:bookId/copies', protect, getBookCopies);

router.post('/copy', protect, authorize('admin', 'staff'), addCopies);
router.delete('/copy/:id', protect, authorize('admin'), deleteCopy);
router.put('/copy/:id', protect, authorize('admin', 'staff'), updateCopyStatus);

// --- BULK IMPORT ---
router.post('/bulk-import-json', protect, authorize('admin'), bulkImportBooksJSON);

// --- LEGACY UPLOAD ---
router.post('/upload', protect, authorize('admin'), upload.single('file'), uploadBookCSV);

export default router;