require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const fs = require('fs');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

// MongoDB Connection
mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/autoscribe', {
    useNewUrlParser: true,
    useUnifiedTopology: true
}).then(() => {
    console.log('Connected to MongoDB');
}).catch(err => {
    console.error('MongoDB connection error:', err.message);
    console.log('Running in offline mode (static files only)');
});

// Models
const User = require('./models/User');
const Exam = require('./models/Exam');
const ScheduledExam = require('./models/ScheduledExam');

// Authentication Middleware
const authenticateToken = (req, res, next) => {
    const token = req.headers['authorization']?.split(' ')[1];
    if (!token) return res.sendStatus(401);

    jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key', (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
};

// File Upload Configuration
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadDir = 'uploads/';
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        cb(null, `${Date.now()}-${file.originalname}`);
    }
});

const upload = multer({ storage });

// Routes
app.post('/api/register', async (req, res) => {
    try {
        const { email, password, role, name } = req.body;
        const hashedPassword = await bcrypt.hash(password, 10);
        
        const user = new User({
            email,
            password: hashedPassword,
            role,
            name
        });
        
        await user.save();
        res.status(201).json({ message: 'User created successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const user = await User.findOne({ email });
        
        if (!user) {
            return res.status(400).json({ message: 'User not found' });
        }
        
        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) {
            return res.status(400).json({ message: 'Invalid password' });
        }
        
        const token = jwt.sign(
            { id: user._id, role: user.role, email: user.email },
            process.env.JWT_SECRET || 'your-secret-key',
            { expiresIn: '24h' }
        );
        
        res.json({ token, user: { id: user._id, email: user.email, role: user.role, name: user.name } });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Exam Routes
app.post('/api/exams', authenticateToken, upload.single('file'), async (req, res) => {
    try {
        const { name, description, duration, difficulty, type } = req.body;
        const exam = new Exam({
            name,
            description,
            duration,
            difficulty,
            type,
            teacher: req.user.id,
            fileUrl: req.file ? `/uploads/${req.file.filename}` : null,
            questions: JSON.parse(req.body.questions || '[]')
        });
        
        await exam.save();
        res.status(201).json(exam);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/exams', authenticateToken, async (req, res) => {
    try {
        const exams = await Exam.find({
            $or: [
                { teacher: req.user.id },
                { status: 'published' }
            ]
        });
        res.json(exams);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Scheduled Exams
app.post('/api/scheduled-exams', authenticateToken, async (req, res) => {
    try {
        const { examId, startTime, endTime, allowedStudents } = req.body;
        const scheduledExam = new ScheduledExam({
            exam: examId,
            teacher: req.user.id,
            startTime,
            endTime,
            allowedStudents,
            status: 'scheduled'
        });
        
        await scheduledExam.save();
        res.status(201).json(scheduledExam);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});


// AI-Powered Transcript Refiner Route
app.post('/api/refine-transcript', authenticateToken, async (req, res) => {
    try {
        const { rawTranscript } = req.body;

        if (!rawTranscript) {
            return res.status(400).json({ error: 'Raw transcript is required.' });
        }

        const scientificRefinerPrompt = `You are a specialized scientific transcriber. Your task is to convert spoken academic text into properly formatted technical notation. Follow these rules strictly:
1.  **Chemicals**: Convert spoken chemical formulas into LaTeX format. Example: 'H two O' becomes $H_2O$. 'carbon dioxide' becomes $CO_2$.
2.  **Math**: Convert spoken mathematical expressions into LaTeX format. Example: 'x squared plus y squared' becomes $x^2 + y^2$. 'integral of x dx' becomes $\int x \, dx$.
3.  **Standardization**: Fix common homophones based on context (e.g., 'sum' instead of 'some' in a math context).
4.  **Output**: Only return the corrected text as a single string.

The student is speaking a mathematical or scientific solution. Transcribe their speech into LaTeX format where applicable.`;

        const fullPrompt = `${scientificRefinerPrompt}\n\nRaw Transcript: "${rawTranscript}"`;

        // NOTE: This is a placeholder for your actual AI service call.
        // const correctedText = await callGemini(fullPrompt);
        // For now, we will simulate the AI call.
        const response = await axios.post('https://api.ai-service.com/v1/refine', {
            prompt: fullPrompt,
            temperature: 0.1,
            max_tokens: 300
        }, {
            headers: {
                'Authorization': `Bearer ${process.env.AI_SERVICE_API_KEY}`,
                'Content-Type': 'application/json'
            }
        });

        // Assuming the AI returns a JSON object like { "correctedText": "..." }
        // If the AI returns just text, you might need to adjust this.
        const correctedText = response.data.correctedText || response.data.text || rawTranscript;

        res.json({ correctedText });

    } catch (error) {
        console.error('AI refiner service error:', error.response ? error.response.data : error.message);
        res.status(500).json({ error: 'Failed to refine transcript.' });
    }
});

// AI-Powered Image Analysis Route
app.post('/api/analyze-image', authenticateToken, async (req, res) => {
    try {
        const { imageUrl } = req.body;

        if (!imageUrl) {
            return res.status(400).json({ error: 'Image URL is required.' });
        }

        const imagePrompt = `Analyze this scientific diagram. Provide a detailed description for a blind student using a 'Spatial Layout' method.
1.  Start with the main title of the diagram or graph.
2.  Describe the X and Y axes for graphs, including their labels and units.
3.  For diagrams, describe the main components and their positions relative to each other (e.g., 'The mitochondria is located to the right of the nucleus').
4.  Explain the relationships, data points, lines, and curves shown.
5.  Conclude with a summary of what the visual represents.`;

        // NOTE: Replace 'https://api.ai-service.com/v1/analyze' with the actual URL of your AI service's vision endpoint.
        const response = await axios.post('https://api.ai-service.com/v1/analyze', {
            prompt: imagePrompt,
            image_url: imageUrl,
            temperature: 0.2
        }, {
            headers: {
                'Authorization': `Bearer ${process.env.AI_SERVICE_API_KEY}`,
                'Content-Type': 'application/json'
            }
        });

        res.json({ description: response.data.description });

    } catch (error) {
        console.error('AI image analysis service error:', error.response ? error.response.data : error.message);
        res.status(500).json({ error: 'Failed to analyze the image due to an internal server error.' });
    }
});

// Start the server
app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});

module.exports = app;
