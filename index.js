const { createClient } = require('@supabase/supabase-js');
const midtransClient = require('midtrans-client');
const crypto = require('crypto');

// Supabase configuration
const SUPABASE_URL = process.env.SUPABASE_URL || 'YOUR_SUPABASE_URL';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || 'YOUR_SUPABASE_SERVICE_KEY';
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// Midtrans configuration
const snap = new midtransClient.Snap({
    isProduction: false,
    serverKey: process.env.MIDTRANS_SERVER_KEY || 'SB-Mid-server-qz6s2MuVJLyecHLXFZypA-u1',
    clientKey: process.env.MIDTRANS_CLIENT_KEY || 'SB-Mid-client-39wLDpap6KFs9ntj'
});

// Digiflazz configuration
const DIGIFLAZZ_USERNAME = process.env.DIGIFLAZZ_USERNAME || 'putri07Vvmqxd';
const DIGIFLAZZ_API_KEY = process.env.DIGIFLAZZ_API_KEY || '5d8b1da6-bce3-588d-9cd8-89c9bb96fc52';

// Load products from JSON
const products = require('./products.json');

// Helper: Hash password
function hashPassword(password) {
    return crypto.createHash('sha256').update(password + 'SALT_PAYPOINT_2025').digest('hex');
}

// Helper: Verify password
function verifyPassword(password, hash) {
    return hashPassword(password) === hash;
}

// Helper: Generate session token
function generateSessionToken() {
    return crypto.randomBytes(32).toString('hex');
}

// Helper: Validate email
function validateEmail(email) {
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return re.test(email);
}

// Helper: Validate phone
function validatePhone(phone) {
    return /^08\d{8,11}$/.test(phone);
}

// Main handler
module.exports = async (req, res) => {
    // CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const { pathname } = new URL(req.url, `http://${req.headers.host}`);

    // Parse body for POST requests
    if (req.method === 'POST' && !req.body) {
        const buffers = [];
        for await (const chunk of req) {
            buffers.push(chunk);
        }
        const data = Buffer.concat(buffers).toString();
        req.body = JSON.parse(data || '{}');
    }

    // ===== AUTHENTICATION ENDPOINTS =====

    // Register
    if (pathname === '/api/auth/register' && req.method === 'POST') {
        try {
            const { name, email, phone, password } = req.body;

            // Validation
            if (!name || !email || !phone || !password) {
                return res.status(400).json({ success: false, message: 'Semua field wajib diisi' });
            }

            if (!validateEmail(email)) {
                return res.status(400).json({ success: false, message: 'Format email tidak valid' });
            }

            if (!validatePhone(phone)) {
                return res.status(400).json({ success: false, message: 'Format nomor HP tidak valid (08xxx)' });
            }

            if (password.length < 6) {
                return res.status(400).json({ success: false, message: 'Password minimal 6 karakter' });
            }

            // Check existing user
            const { data: existing } = await supabase
                .from('users')
                .select('id')
                .or(`email.eq.${email},phone.eq.${phone}`)
                .single();

            if (existing) {
                return res.status(400).json({ success: false, message: 'Email atau nomor HP sudah terdaftar' });
            }

            // Create user
            const { data: user, error: userError } = await supabase
                .from('users')
                .insert({
                    name,
                    email,
                    phone,
                    password_hash: hashPassword(password)
                })
                .select()
                .single();

            if (userError) throw userError;

            // Create wallet
            await supabase.from('wallets').insert({ user_id: user.id, phone });

            // Create session
            const sessionToken = generateSessionToken();
            await supabase.from('sessions').insert({
                user_id: user.id,
                token: sessionToken,
                expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
            });

            return res.status(200).json({
                success: true,
                message: 'Registrasi berhasil',
                user: { id: user.id, name: user.name, email: user.email, phone: user.phone },
                session_token: sessionToken
            });
        } catch (error) {
            console.error('Register error:', error);
            return res.status(500).json({ success: false, message: 'Gagal registrasi', error: error.message });
        }
    }

    // Login
    if (pathname === '/api/auth/login' && req.method === 'POST') {
        try {
            const { identifier, password } = req.body;

            if (!identifier || !password) {
                return res.status(400).json({ success: false, message: 'Email/HP dan password wajib diisi' });
            }

            // Find user
            const { data: user } = await supabase
                .from('users')
                .select('*')
                .or(`email.eq.${identifier},phone.eq.${identifier}`)
                .eq('status', 'active')
                .single();

            if (!user || !verifyPassword(password, user.password_hash)) {
                return res.status(401).json({ success: false, message: 'Email/HP atau password salah' });
            }

            // Create session
            const sessionToken = generateSessionToken();
            await supabase.from('sessions').insert({
                user_id: user.id,
                token: sessionToken,
                expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
            });

            // Update last login
            await supabase.from('users').update({ last_login: new Date().toISOString() }).eq('id', user.id);

            return res.status(200).json({
                success: true,
                message: 'Login berhasil',
                user: { id: user.id, name: user.name, email: user.email, phone: user.phone },
                session_token: sessionToken
            });
        } catch (error) {
            console.error('Login error:', error);
            return res.status(500).json({ success: false, message: 'Gagal login', error: error.message });
        }
    }

    // Logout
    if (pathname === '/api/auth/logout' && req.method === 'POST') {
        try {
            const { session_token } = req.body;
            if (session_token) {
                await supabase.from('sessions').delete().eq('token', session_token);
            }
            return res.status(200).json({ success: true, message: 'Logout berhasil' });
        } catch (error) {
            return res.status(500).json({ success: false, message: 'Gagal logout' });
        }
    }

    // Get profile
    if (pathname === '/api/auth/profile' && req.method === 'GET') {
        try {
            const authHeader = req.headers.authorization;
            const token = authHeader?.replace('Bearer ', '');

            if (!token) {
                return res.status(401).json({ success: false, message: 'Unauthorized' });
            }

            // Verify session
            const { data: session } = await supabase
                .from('sessions')
                .select('*, users(*)')
                .eq('token', token)
                .gt('expires_at', new Date().toISOString())
                .single();

            if (!session) {
                return res.status(401).json({ success: false, message: 'Session expired' });
            }

            // Get wallet
            const { data: wallet } = await supabase
                .from('wallets')
                .select('*')
                .eq('user_id', session.user_id)
                .single();

            // Get transaction count
            const { count } = await supabase
                .from('transactions')
                .select('*', { count: 'exact', head: true })
                .eq('user_id', session.user_id);

            return res.status(200).json({
                success: true,
                user: {
                    id: session.users.id,
                    name: session.users.name,
                    email: session.users.email,
                    phone: session.users.phone,
                    balance: wallet?.balance || 0,
                    transaction_count: count || 0
                }
            });
        } catch (error) {
            return res.status(500).json({ success: false, message: 'Gagal mengambil profil' });
        }
    }

    // ===== WALLET ENDPOINTS =====

    // Get customer balance
    if (pathname === '/api/customer/balance' && req.method === 'GET') {
        try {
            const phone = new URL(req.url, `http://${req.headers.host}`).searchParams.get('phone');

            // Get or create wallet
            let { data: wallet } = await supabase
                .from('wallets')
                .select('*')
                .eq('phone', phone)
                .single();

            if (!wallet) {
                const { data: newWallet } = await supabase
                    .from('wallets')
                    .insert({ phone, balance: 0 })
                    .select()
                    .single();
                wallet = newWallet;
            }

            // Get transactions
            const { data: transactions } = await supabase
                .from('transactions')
                .select('*')
                .eq('phone', phone)
                .order('created_at', { ascending: false })
                .limit(50);

            return res.status(200).json({
                success: true,
                balance: parseFloat(wallet.balance),
                transactions: transactions || []
            });
        } catch (error) {
            console.error('Balance error:', error);
            return res.status(500).json({ success: false, message: 'Gagal mengambil balance' });
        }
    }

    // Top-up
    if (pathname === '/api/customer/topup' && req.method === 'POST') {
        try {
            const { phone, amount } = req.body;

            if (!phone || !amount || amount < 10000) {
                return res.status(400).json({ success: false, message: 'Data tidak valid' });
            }

            const orderId = 'TOPUP-' + Date.now();
            const parameter = {
                transaction_details: {
                    order_id: orderId,
                    gross_amount: amount
                },
                customer_details: {
                    first_name: 'Customer',
                    phone: phone
                },
                item_details: [{
                    id: 'topup',
                    price: amount,
                    quantity: 1,
                    name: 'Top-Up Saldo'
                }]
            };

            const transaction = await snap.createTransaction(parameter);

            // Save pending transaction
            await supabase.from('transactions').insert({
                phone,
                type: 'topup',
                amount,
                description: 'Top-Up Saldo',
                payment_method: 'midtrans',
                status: 'pending',
                metadata: { order_id: orderId, snap_token: transaction.token }
            });

            return res.status(200).json({
                success: true,
                snap_token: transaction.token,
                order_id: orderId
            });
        } catch (error) {
            console.error('Top-up error:', error);
            return res.status(500).json({ success: false, message: 'Gagal membuat top-up' });
        }
    }

    // ===== ADMIN ENDPOINTS =====

    // Admin login
    if (pathname === '/api/admin/login' && req.method === 'POST') {
        try {
            const { username, password } = req.body;
            const ADMIN_USERNAME = 'admin';
            const ADMIN_PASSWORD = 'paypoint2025';

            if (username === ADMIN_USERNAME && password === ADMIN_PASSWORD) {
                const adminToken = generateSessionToken();
                return res.status(200).json({
                    success: true,
                    message: 'Admin login berhasil',
                    admin_token: adminToken
                });
            } else {
                return res.status(401).json({ success: false, message: 'Username atau password salah' });
            }
        } catch (error) {
            return res.status(500).json({ success: false, message: 'Gagal login admin' });
        }
    }

    // Admin dashboard stats
    if (pathname === '/api/admin/dashboard' && req.method === 'GET') {
        try {
            const { data: stats } = await supabase.rpc('get_admin_stats');

            return res.status(200).json({
                success: true,
                stats: stats[0] || {
                    total_users: 0,
                    total_transactions: 0,
                    total_revenue: 0,
                    total_balance: 0,
                    transactions_today: 0,
                    revenue_today: 0
                }
            });
        } catch (error) {
            return res.status(500).json({ success: false, message: 'Gagal mengambil stats' });
        }
    }

    // Admin get users
    if (pathname === '/api/admin/users' && req.method === 'GET') {
        try {
            const { data: users } = await supabase
                .from('users')
                .select(`
                    *,
                    wallets(balance, total_topup, total_spent)
                `)
                .order('created_at', { ascending: false });

            return res.status(200).json({ success: true, users });
        } catch (error) {
            return res.status(500).json({ success: false, message: 'Gagal mengambil users' });
        }
    }

    // Admin get transactions
    if (pathname === '/api/admin/transactions' && req.method === 'GET') {
        try {
            const { data: transactions } = await supabase
                .from('transactions')
                .select(`
                    *,
                    users(name, email)
                `)
                .order('created_at', { ascending: false })
                .limit(100);

            return res.status(200).json({ success: true, transactions });
        } catch (error) {
            return res.status(500).json({ success: false, message: 'Gagal mengambil transactions' });
        }
    }

    // ===== PRODUCTS =====

    // Get products
    if (pathname === '/api/products' && req.method === 'GET') {
        const type = new URL(req.url, `http://${req.headers.host}`).searchParams.get('type');
        
        if (!type || !['pulsa', 'data', 'pln'].includes(type)) {
            return res.status(400).json({ success: false, message: 'Invalid type' });
        }

        const filteredProducts = products.filter(p => p.category === type);

        return res.status(200).json({
            success: true,
            products: filteredProducts,
            count: filteredProducts.length
        });
    }

    // Default response
    return res.status(404).json({ success: false, message: 'Endpoint not found' });
};
