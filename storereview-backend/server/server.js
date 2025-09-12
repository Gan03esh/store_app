const express = require('express');
const mysql = require('mysql2/promise');
require('dotenv').config();
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cors = require('cors');

const app = express();
app.use(express.json());

// CORS configuration
const corsOptions = {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    credentials: true,
    optionsSuccessStatus: 200
};
app.use(cors(corsOptions));

// MySQL database setup
const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT
});

// Initialize database tables
const initializeDatabase = async () => {
    try {
        const conn = await pool.getConnection();

        // Create users table
        await conn.query(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                username VARCHAR(255) UNIQUE,
                email VARCHAR(255) NOT NULL UNIQUE,
                address TEXT,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(50) DEFAULT 'normal_user',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // Create stores table
        await conn.query(`
            CREATE TABLE IF NOT EXISTS stores (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                name VARCHAR(255) NOT NULL,
                address TEXT NOT NULL,
                phone VARCHAR(20),
                website VARCHAR(255),
                description TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);

        // Create ratings table
        await conn.query(`
            CREATE TABLE IF NOT EXISTS ratings (
                id INT AUTO_INCREMENT PRIMARY KEY,
                store_id INT NOT NULL,
                user_id INT NOT NULL,
                rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
                comment TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);

        conn.release();
        console.log('✅ Database tables initialized successfully');
    } catch (error) {
        console.error('❌ Error initializing database:', error);
    }
};

// Initialize database on startup
initializeDatabase();

// Routes
app.get('/', (req, res) => {
    res.send('Backend server is running with MySQL!');
});

// Test DB connection
app.get('/test-db', async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT 1 + 1 AS solution');
        res.json({
            message: 'MySQL database connection successful!',
            solution: rows[0].solution
        });
    } catch (error) {
        console.error('Database connection error:', error);
        res.status(500).json({
            message: 'Database connection failed',
            error: error.message
        });
    }
});

// ================== USER ROUTES ==================

// Get all users
app.get('/api/users', async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT id, name, email, address, role FROM users');
        const users = rows.map(u => ({
            ...u,
            status: 'active',
            rating: null
        }));
        res.status(200).json({ users });
    } catch (error) {
        console.error('Error fetching users:', error);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// Register
app.post('/api/register', async (req, res) => {
    const { name, username, email, address, password, role } = req.body;

    if (!name || !email || !password) {
        return res.status(400).json({ message: 'Name, email, and password are required' });
    }

    try {
        const [existingUser] = await pool.query(
            'SELECT * FROM users WHERE username = ? OR email = ?',
            [username, email]
        );

        if (existingUser.length > 0) {
            return res.status(409).json({ message: 'Username or email already exists' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const [result] = await pool.query(
            'INSERT INTO users (name, username, email, address, password, role) VALUES (?, ?, ?, ?, ?, ?)',
            [name, username || email, email, address, hashedPassword, role || 'normal_user']
        );

        res.status(201).json({
            message: 'User registered successfully',
            userId: result.insertId
        });
    } catch (error) {
        console.error('Error registering user:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Login
app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ message: 'Email and password are required' });
    }

    try {
        const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);

        if (rows.length === 0) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        const user = rows[0];
        const isPasswordValid = await bcrypt.compare(password, user.password);

        if (!isPasswordValid) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        const token = jwt.sign(
            { id: user.id, username: user.username, role: user.role },
            process.env.JWT_SECRET,
            { expiresIn: '1h' }
        );

        res.status(200).json({
            message: 'Logged in successfully',
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });
    } catch (error) {
        console.error('Error logging in user:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// ================== AUTH MIDDLEWARE ==================
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) return res.sendStatus(401);

    jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
};

// ================== STORE ROUTES ==================

// Create store
app.post('/api/stores', authenticateToken, async (req, res) => {
    const { name, address, phone, website, description } = req.body;
    const userId = req.user.id;

    if (!name || !address) {
        return res.status(400).json({ message: 'Store name and address are required.' });
    }

    try {
        const [result] = await pool.query(
            'INSERT INTO stores (user_id, name, address, phone, website, description) VALUES (?, ?, ?, ?, ?, ?)',
            [userId, name, address, phone, website, description]
        );

        res.status(201).json({
            message: 'Store created successfully',
            storeId: result.insertId
        });
    } catch (error) {
        console.error('Error creating store:', error);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// Get stores
app.get('/api/stores', async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT s.*, u.name as owner_name
            FROM stores s
            LEFT JOIN users u ON s.user_id = u.id
        `);
        res.status(200).json({ stores: rows });
    } catch (error) {
        console.error('Error fetching stores:', error);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ================== RATING ROUTES ==================

// Add rating
app.post('/api/ratings', authenticateToken, async (req, res) => {
    const { store_id, rating, comment } = req.body;
    const userId = req.user.id;

    if (!store_id || !rating) {
        return res.status(400).json({ message: 'Store ID and rating are required.' });
    }

    try {
        const [result] = await pool.query(
            'INSERT INTO ratings (store_id, user_id, rating, comment) VALUES (?, ?, ?, ?)',
            [store_id, userId, rating, comment]
        );

        res.status(201).json({
            message: 'Rating added successfully',
            ratingId: result.insertId
        });
    } catch (error) {
        console.error('Error adding rating:', error);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// Get ratings for a store
app.get('/api/stores/:store_id/ratings', async (req, res) => {
    const { store_id } = req.params;
    try {
        const [rows] = await pool.query(
            'SELECT r.*, u.name FROM ratings r JOIN users u ON r.user_id = u.id WHERE r.store_id = ?',
            [store_id]
        );
        res.status(200).json(rows);
    } catch (error) {
        console.error('Error fetching ratings for store:', error);
        res.status(500).json({ message: 'Internal server error' });
    }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT} with MySQL`);
});
