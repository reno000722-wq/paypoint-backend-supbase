# 🗄️ SUPABASE MIGRATION GUIDE

## Step 1: Create Supabase Project

1. Go to https://supabase.com
2. Sign up / Login
3. Click "New Project"
4. Fill in:
   - Name: `paypoint-ppob`
   - Database Password: `[GENERATE STRONG PASSWORD]`
   - Region: `Southeast Asia (Singapore)`
5. Click "Create new project"
6. Wait 2-3 minutes for setup

---

## Step 2: Database Schema

Run these SQL commands in Supabase SQL Editor:

### 1. Users Table

```sql
-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Users table
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) UNIQUE NOT NULL,
    phone VARCHAR(20) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    password_hash TEXT NOT NULL,
    is_reseller BOOLEAN DEFAULT FALSE,
    reseller_markup DECIMAL(5,2) DEFAULT 10.00,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    last_login TIMESTAMP WITH TIME ZONE,
    status VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active', 'blocked', 'suspended'))
);

-- Index for faster queries
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_phone ON users(phone);
CREATE INDEX idx_users_status ON users(status);
```

### 2. Wallets Table

```sql
-- Wallets table (customer balance)
CREATE TABLE wallets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    phone VARCHAR(20) UNIQUE NOT NULL,
    balance DECIMAL(15,2) DEFAULT 0.00 CHECK (balance >= 0),
    total_topup DECIMAL(15,2) DEFAULT 0.00,
    total_spent DECIMAL(15,2) DEFAULT 0.00,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Index
CREATE INDEX idx_wallets_user_id ON wallets(user_id);
CREATE INDEX idx_wallets_phone ON wallets(phone);

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_wallets_updated_at
    BEFORE UPDATE ON wallets
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();
```

### 3. Transactions Table

```sql
-- Transactions table
CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    wallet_id UUID REFERENCES wallets(id) ON DELETE SET NULL,
    phone VARCHAR(20) NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('topup', 'purchase', 'refund', 'commission')),
    amount DECIMAL(15,2) NOT NULL,
    balance_before DECIMAL(15,2),
    balance_after DECIMAL(15,2),
    description TEXT,
    product_sku VARCHAR(50),
    product_name VARCHAR(255),
    customer_number VARCHAR(50),
    payment_method VARCHAR(20) CHECK (payment_method IN ('balance', 'midtrans')),
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed', 'refunded')),
    metadata JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX idx_transactions_user_id ON transactions(user_id);
CREATE INDEX idx_transactions_wallet_id ON transactions(wallet_id);
CREATE INDEX idx_transactions_phone ON transactions(phone);
CREATE INDEX idx_transactions_type ON transactions(type);
CREATE INDEX idx_transactions_status ON transactions(status);
CREATE INDEX idx_transactions_created_at ON transactions(created_at DESC);
```

### 4. Sessions Table

```sql
-- Sessions table (for authentication)
CREATE TABLE sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    token TEXT UNIQUE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    ip_address VARCHAR(45),
    user_agent TEXT
);

-- Index
CREATE INDEX idx_sessions_token ON sessions(token);
CREATE INDEX idx_sessions_user_id ON sessions(user_id);
CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);

-- Auto-delete expired sessions
CREATE OR REPLACE FUNCTION delete_expired_sessions()
RETURNS void AS $$
BEGIN
    DELETE FROM sessions WHERE expires_at < NOW();
END;
$$ LANGUAGE plpgsql;
```

### 5. Vouchers Table

```sql
-- Vouchers table (for promo codes)
CREATE TABLE vouchers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(50) UNIQUE NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('discount_percentage', 'discount_fixed', 'cashback')),
    value DECIMAL(15,2) NOT NULL,
    min_transaction DECIMAL(15,2) DEFAULT 0,
    max_discount DECIMAL(15,2),
    usage_limit INTEGER,
    used_count INTEGER DEFAULT 0,
    valid_from TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    valid_until TIMESTAMP WITH TIME ZONE,
    status VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'expired')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Index
CREATE INDEX idx_vouchers_code ON vouchers(code);
CREATE INDEX idx_vouchers_status ON vouchers(status);
```

### 6. Voucher Usage Table

```sql
-- Track voucher usage
CREATE TABLE voucher_usage (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    voucher_id UUID REFERENCES vouchers(id) ON DELETE CASCADE,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    discount_amount DECIMAL(15,2) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Index
CREATE INDEX idx_voucher_usage_voucher_id ON voucher_usage(voucher_id);
CREATE INDEX idx_voucher_usage_user_id ON voucher_usage(user_id);
```

### 7. Admin Logs Table

```sql
-- Admin activity logs
CREATE TABLE admin_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    admin_email VARCHAR(255) NOT NULL,
    action VARCHAR(100) NOT NULL,
    target_type VARCHAR(50),
    target_id UUID,
    details JSONB,
    ip_address VARCHAR(45),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Index
CREATE INDEX idx_admin_logs_created_at ON admin_logs(created_at DESC);
```

---

## Step 3: Row Level Security (RLS)

Enable RLS for security:

```sql
-- Enable RLS on all tables
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE vouchers ENABLE ROW LEVEL SECURITY;
ALTER TABLE voucher_usage ENABLE ROW LEVEL SECURITY;

-- Users can only read their own data
CREATE POLICY "Users can view own data" ON users
    FOR SELECT USING (auth.uid()::text = id::text);

-- Wallets policies
CREATE POLICY "Users can view own wallet" ON wallets
    FOR SELECT USING (auth.uid()::text = user_id::text);

-- Transactions policies
CREATE POLICY "Users can view own transactions" ON transactions
    FOR SELECT USING (auth.uid()::text = user_id::text);

-- Public can read active vouchers
CREATE POLICY "Anyone can view active vouchers" ON vouchers
    FOR SELECT USING (status = 'active' AND valid_until > NOW());
```

---

## Step 4: Useful Functions

```sql
-- Function: Get user balance
CREATE OR REPLACE FUNCTION get_user_balance(p_phone VARCHAR)
RETURNS DECIMAL(15,2) AS $$
DECLARE
    v_balance DECIMAL(15,2);
BEGIN
    SELECT balance INTO v_balance
    FROM wallets
    WHERE phone = p_phone;
    
    RETURN COALESCE(v_balance, 0);
END;
$$ LANGUAGE plpgsql;

-- Function: Update wallet balance
CREATE OR REPLACE FUNCTION update_wallet_balance(
    p_phone VARCHAR,
    p_amount DECIMAL,
    p_type VARCHAR
)
RETURNS BOOLEAN AS $$
DECLARE
    v_wallet_id UUID;
    v_current_balance DECIMAL(15,2);
BEGIN
    -- Get wallet
    SELECT id, balance INTO v_wallet_id, v_current_balance
    FROM wallets
    WHERE phone = p_phone;
    
    -- If wallet doesn't exist, create it
    IF v_wallet_id IS NULL THEN
        INSERT INTO wallets (phone, balance)
        VALUES (p_phone, 0)
        RETURNING id, balance INTO v_wallet_id, v_current_balance;
    END IF;
    
    -- Update balance
    IF p_type = 'topup' THEN
        UPDATE wallets
        SET balance = balance + p_amount,
            total_topup = total_topup + p_amount
        WHERE id = v_wallet_id;
    ELSIF p_type = 'purchase' THEN
        -- Check sufficient balance
        IF v_current_balance < p_amount THEN
            RETURN FALSE;
        END IF;
        
        UPDATE wallets
        SET balance = balance - p_amount,
            total_spent = total_spent + p_amount
        WHERE id = v_wallet_id;
    END IF;
    
    RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

-- Function: Get dashboard stats
CREATE OR REPLACE FUNCTION get_admin_stats()
RETURNS TABLE (
    total_users BIGINT,
    total_transactions BIGINT,
    total_revenue DECIMAL(15,2),
    total_balance DECIMAL(15,2),
    transactions_today BIGINT,
    revenue_today DECIMAL(15,2)
) AS $$
BEGIN
    RETURN QUERY
    SELECT
        (SELECT COUNT(*) FROM users WHERE status = 'active'),
        (SELECT COUNT(*) FROM transactions WHERE status = 'success'),
        (SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE type = 'purchase' AND status = 'success'),
        (SELECT COALESCE(SUM(balance), 0) FROM wallets),
        (SELECT COUNT(*) FROM transactions WHERE DATE(created_at) = CURRENT_DATE AND status = 'success'),
        (SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE DATE(created_at) = CURRENT_DATE AND type = 'purchase' AND status = 'success');
END;
$$ LANGUAGE plpgsql;
```

---

## Step 5: Sample Data (Optional)

```sql
-- Insert sample admin (for testing)
INSERT INTO users (email, phone, name, password_hash)
VALUES (
    'admin@paypoint.com',
    '081234567890',
    'Admin PayPoint',
    'hashed_password_here' -- Use proper hash in production
);

-- Insert sample voucher
INSERT INTO vouchers (code, type, value, min_transaction, valid_until)
VALUES (
    'WELCOME10',
    'discount_percentage',
    10.00,
    10000.00,
    NOW() + INTERVAL '30 days'
);
```

---

## Step 6: Get Your Credentials

After running all SQL:

1. Go to Settings → API
2. Copy these values:
   - **Project URL**: `https://xxx.supabase.co`
   - **anon public key**: `eyJhbGc...` (long string)
   - **service_role key**: `eyJhbGc...` (long string)

---

## 🎉 Database Ready!

Next step: Update backend code to use Supabase instead of in-memory storage!

---

## 📊 Database Structure:

```
users
├── id (UUID)
├── email (unique)
├── phone (unique)
├── name
├── password_hash
├── is_reseller
└── created_at

wallets
├── id (UUID)
├── user_id (FK)
├── phone (unique)
├── balance
└── total_topup

transactions
├── id (UUID)
├── user_id (FK)
├── wallet_id (FK)
├── type (topup/purchase)
├── amount
├── description
└── created_at

sessions
├── id (UUID)
├── user_id (FK)
├── token (unique)
└── expires_at

vouchers
├── id (UUID)
├── code (unique)
├── type
├── value
└── valid_until
```

---

## 🔐 Security Features:

✅ Row Level Security (RLS)
✅ UUID primary keys
✅ Foreign key constraints
✅ Check constraints
✅ Indexes for performance
✅ Auto-expire sessions
✅ Password hashing

---

## 💡 Benefits:

✅ **Permanent data** - No more data loss
✅ **Scalable** - Handle 1000+ users
✅ **Fast** - Optimized indexes
✅ **Secure** - RLS + constraints
✅ **Backup** - Auto daily backups
✅ **Analytics** - Built-in dashboard

---

**RUN THESE SQL COMMANDS IN SUPABASE NOW!**

After done, tell me and I'll create the updated backend code! 😊
