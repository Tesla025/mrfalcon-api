// ==========================================
// MR FALCON DATA HUB - BACKEND SERVER
// ==========================================

const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { Pool } = require('pg');

const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));


// ==========================================
// DATABASE CONNECTION
// ==========================================

if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is missing');
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});


// ==========================================
// DATABASE TABLES
// ==========================================

async function initializeDatabase() {

    await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
            username TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            display_name TEXT NOT NULL,
            pin_hash TEXT NOT NULL,
            balance NUMERIC(12,2) DEFAULT 0,
            orders JSONB DEFAULT '[]'::jsonb,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS deposits (
            id TEXT PRIMARY KEY,
            customer TEXT NOT NULL REFERENCES users(username),
            customer_name TEXT NOT NULL,
            amount NUMERIC(12,2) NOT NULL,
            txn TEXT NOT NULL,
            status TEXT DEFAULT 'pending',
            date TIMESTAMPTZ DEFAULT NOW(),
            approved_at TIMESTAMPTZ,
            rejected_at TIMESTAMPTZ
        )
    `);

    await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS unique_deposit_txn
        ON deposits (LOWER(txn))
    `);

    console.log('PostgreSQL database initialized');
}


// ==========================================
// HELPER FUNCTIONS
// ==========================================

function hashPin(pin, salt) {
    return crypto.scryptSync(pin, salt, 64).toString('hex');
}

function createPinHash(pin) {
    const salt = crypto.randomBytes(16).toString('hex');

    return salt + ':' + hashPin(pin, salt);
}

function verifyPin(pin, storedHash) {

    if (!storedHash || !storedHash.includes(':')) {
        return false;
    }

    const [salt, originalHash] = storedHash.split(':');

    if (!salt || !originalHash) {
        return false;
    }

    const calculated = Buffer.from(hashPin(pin, salt), 'hex');
    const original = Buffer.from(originalHash, 'hex');

    return calculated.length === original.length &&
        crypto.timingSafeEqual(calculated, original);
}

function validAmount(amount) {

    return Number.isFinite(Number(amount)) &&
        Number(amount) > 0 &&
        Number(amount) <= 1000000;
}

function formatUser(row) {

    return {
        username: row.username,
        name: row.name,
        displayName: row.display_name,
        balance: Number(row.balance),
        orders: row.orders || []
    };
}

async function findUser(customer) {

    const key = String(customer || '').trim().toLowerCase();

    const result = await pool.query(
        'SELECT * FROM users WHERE username = $1',
        [key]
    );

    return result.rows[0] || null;
}


// ==========================================
// ADMIN AUTHENTICATION
// ==========================================

function requireAdmin(req, res, next) {

    const token = req.headers['x-admin-token'];
    const secret = process.env.ADMIN_TOKEN;

    if (!secret) {
        return res.status(503).json({
            status: 'error',
            message: 'Admin authentication is not configured'
        });
    }

    if (
        typeof token !== 'string' ||
        token.length !== secret.length ||
        !crypto.timingSafeEqual(
            Buffer.from(token),
            Buffer.from(secret)
        )
    ) {
        return res.status(401).json({
            status: 'error',
            message: 'Unauthorised admin access'
        });
    }

    next();
}


// ==========================================
// CUSTOMER LOGIN / REGISTRATION
// ==========================================

app.post('/auth', async (req, res) => {

    try {

        const name = String(req.body.name || '').trim();
        const pin = String(req.body.pin || '').trim();

        const key = name.toLowerCase();

        if (!name || !pin) {
            return res.status(400).json({
                status: 'error',
                message: 'Enter name and PIN'
            });
        }

        if (pin.length < 4 || pin.length > 20) {
            return res.status(400).json({
                status: 'error',
                message: 'PIN must contain between 4 and 20 characters'
            });
        }

        let user = await findUser(key);

        if (!user) {

            const result = await pool.query(`
                INSERT INTO users
                (username, name, display_name, pin_hash, balance, orders)
                VALUES ($1, $2, $2, $3, 0, '[]'::jsonb)
                ON CONFLICT (username) DO NOTHING
                RETURNING *
            `, [
                key,
                name,
                createPinHash(pin)
            ]);

            user = result.rows[0] || await findUser(key);

            if (!user) {
                throw new Error('Could not create customer account');
            }

            if (
                !result.rows[0] &&
                !verifyPin(pin, user.pin_hash)
            ) {
                return res.status(401).json({
                    status: 'error',
                    message: 'Wrong PIN'
                });
            }

        } else if (!verifyPin(pin, user.pin_hash)) {

            return res.status(401).json({
                status: 'error',
                message: 'Wrong PIN'
            });
        }

        res.json({
            status: 'success',
            user: formatUser(user)
        });

    } catch (error) {

        console.error('AUTH ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: 'Authentication failed'
        });
    }
});


// ==========================================
// GET CUSTOMER ACCOUNT
// ==========================================

app.get('/user', async (req, res) => {

    try {

        const user = await findUser(req.query.name);

        if (!user) {
            return res.status(404).json({
                status: 'error',
                message: 'User not found'
            });
        }

        const depositsResult = await pool.query(`
            SELECT id, customer, customer_name, amount,
                   txn, status, date, approved_at, rejected_at
            FROM deposits
            WHERE customer = $1
            ORDER BY date DESC
        `, [user.username]);

        res.json({
            status: 'success',
            user: formatUser(user),
            deposits: depositsResult.rows
        });

    } catch (error) {

        console.error('GET USER ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: 'Could not load customer account'
        });
    }
});


// ==========================================
// ADMIN: GET ALL USERS
// ==========================================

app.get('/admin/users', requireAdmin, async (req, res) => {

    try {

        const result = await pool.query(
            'SELECT * FROM users ORDER BY created_at DESC'
        );

        res.json({
            status: 'success',
            users: result.rows.map(formatUser)
        });

    } catch (error) {

        console.error('ADMIN USERS ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: 'Could not load users'
        });
    }
});


// ==========================================
// CUSTOMER: SUBMIT WALLET DEPOSIT
// ==========================================

app.post('/deposit', async (req, res) => {

    let client;

    try {

        client = await pool.connect();

        const customer = String(
            req.body.customer || ''
        ).trim().toLowerCase();

        const txn = String(
            req.body.txn || ''
        ).trim();

        const amount = Number(req.body.amount);

        if (!customer || !txn || !validAmount(amount)) {

            return res.status(400).json({
                status: 'error',
                message: 'Enter a valid customer, amount and transaction reference'
            });
        }

        await client.query('BEGIN');

        const result = await client.query(
            'SELECT * FROM users WHERE username = $1 FOR UPDATE',
            [customer]
        );

        const user = result.rows[0];

        if (!user) {

            await client.query('ROLLBACK');

            return res.status(404).json({
                status: 'error',
                message: 'Customer not found'
            });
        }

        const id = 'DEP-' + crypto.randomUUID();

        const depositResult = await client.query(`
            INSERT INTO deposits
            (id, customer, customer_name, amount, txn)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING *
        `, [
            id,
            customer,
            user.display_name,
            amount,
            txn
        ]);

        const deposit = depositResult.rows[0];

        const orders = user.orders || [];

        orders.push({
            id,
            item: 'Wallet Deposit GH₵ ' + amount.toFixed(2),
            to: user.display_name,
            amount,
            status: 'Pending',
            txn,
            time: new Date().toLocaleTimeString(),
            date: new Date().toLocaleString()
        });

        await client.query(
            'UPDATE users SET orders = $1 WHERE username = $2',
            [JSON.stringify(orders), customer]
        );

        await client.query('COMMIT');

        res.json({
            status: 'success',
            message: 'Deposit submitted for verification',
            deposit,
            user: {
                ...formatUser(user),
                orders
            }
        });

    } catch (error) {

        if (client) {
            await client.query('ROLLBACK').catch(() => {});
        }

        if (error.code === '23505') {

            return res.status(409).json({
                status: 'error',
                message: 'This transaction reference has already been submitted'
            });
        }

        console.error('DEPOSIT ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: 'Deposit submission failed'
        });

    } finally {

        if (client) {
            client.release();
        }
    }
});


// ==========================================
// ADMIN: GET ALL DEPOSITS
// ==========================================

app.get('/admin/deposits', requireAdmin, async (req, res) => {

    try {

        const result = await pool.query(`
            SELECT *
            FROM deposits
            ORDER BY date DESC
        `);

        res.json({
            status: 'success',
            deposits: result.rows
        });

    } catch (error) {

        console.error('GET DEPOSITS ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: 'Could not load deposits'
        });
    }
});


// ==========================================
// ADMIN: APPROVE DEPOSIT
// ==========================================

app.post('/admin/deposits/:id/approve', requireAdmin, async (req, res) => {

    let client;

    try {

        client = await pool.connect();

        const id = req.params.id;

        await client.query('BEGIN');

        const depositResult = await client.query(
            'SELECT * FROM deposits WHERE id = $1 FOR UPDATE',
            [id]
        );

        const deposit = depositResult.rows[0];

        if (!deposit) {

            await client.query('ROLLBACK');

            return res.status(404).json({
                status: 'error',
                message: 'Deposit not found'
            });
        }

        if (deposit.status !== 'pending') {

            await client.query('ROLLBACK');

            return res.status(400).json({
                status: 'error',
                message: 'This deposit has already been processed'
            });
        }

        const userResult = await client.query(
            'SELECT * FROM users WHERE username = $1 FOR UPDATE',
            [deposit.customer]
        );

        const user = userResult.rows[0];

        if (!user) {

            await client.query('ROLLBACK');

            return res.status(404).json({
                status: 'error',
                message: 'Customer account not found'
            });
        }

        const newBalance =
            Number(user.balance) + Number(deposit.amount);

        const orders = user.orders || [];

        const updatedOrders = orders.map(order => {

            if (order.id === deposit.id) {
                return {
                    ...order,
                    status: 'Successful'
                };
            }

            return order;
        });

        await client.query(`
            UPDATE users
            SET balance = $1, orders = $2
            WHERE username = $3
        `, [
            newBalance,
            JSON.stringify(updatedOrders),
            deposit.customer
        ]);

        await client.query(`
            UPDATE deposits
            SET status = 'approved',
                approved_at = NOW()
            WHERE id = $1
        `, [id]);

        await client.query('COMMIT');

        res.json({
            status: 'success',
            message: 'Deposit approved successfully',
            balance: newBalance
        });

    } catch (error) {

        if (client) {
            await client.query('ROLLBACK').catch(() => {});
        }

        console.error('APPROVE DEPOSIT ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: 'Could not approve deposit'
        });

    } finally {

        if (client) {
            client.release();
        }
    }
});


// ==========================================
// ADMIN: REJECT DEPOSIT
// ==========================================

app.post('/admin/deposits/:id/reject', requireAdmin, async (req, res) => {

    let client;

    try {

        client = await pool.connect();

        const id = req.params.id;

        await client.query('BEGIN');

        const depositResult = await client.query(
            'SELECT * FROM deposits WHERE id = $1 FOR UPDATE',
            [id]
        );

        const deposit = depositResult.rows[0];

        if (!deposit) {

            await client.query('ROLLBACK');

            return res.status(404).json({
                status: 'error',
                message: 'Deposit not found'
            });
        }

        if (deposit.status !== 'pending') {

            await client.query('ROLLBACK');

            return res.status(400).json({
                status: 'error',
                message: 'This deposit has already been processed'
            });
        }

        const userResult = await client.query(
            'SELECT * FROM users WHERE username = $1 FOR UPDATE',
            [deposit.customer]
        );

        const user = userResult.rows[0];

        if (!user) {

            await client.query('ROLLBACK');

            return res.status(404).json({
                status: 'error',
                message: 'Customer account not found'
            });
        }

        const orders = user.orders || [];

        const updatedOrders = orders.map(order => {

            if (order.id === deposit.id) {
                return {
                    ...order,
                    status: 'Failed'
                };
            }

            return order;
        });

        await client.query(
            'UPDATE users SET orders = $1 WHERE username = $2',
            [
                JSON.stringify(updatedOrders),
                deposit.customer
            ]
        );

        await client.query(`
            UPDATE deposits
            SET status = 'rejected',
                rejected_at = NOW()
            WHERE id = $1
        `, [id]);

        await client.query('COMMIT');

        res.json({
            status: 'success',
            message: 'Deposit rejected successfully'
        });

    } catch (error) {

        if (client) {
            await client.query('ROLLBACK').catch(() => {});
        }

        console.error('REJECT DEPOSIT ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: 'Could not reject deposit'
        });

    } finally {

        if (client) {
            client.release();
        }
    }
});


// ==========================================
// DATA BUNDLE PRICES
// ==========================================

const PRICES = {

    mtn: {
        '1': 4.5,
        '2': 9,
        '3': 12.5,
        '4': 17,
        '5': 21.5,
        '6': 25.8,
        '8': 34.4,
        '10': 43,
        '15': 64.5,
        '20': 84,
        '25': 105,
        '30': 126,
        '40': 168,
        '50': 210
    },

    telecel: {
        '2': 10,
        '5': 22,
        '10': 38,
        '15': 55,
        '20': 70
    },

    ishare: {
        '2': 9,
        '3': 13,
        '5': 20,
        '7': 28,
        '10': 35,
        '15': 50,
        '20': 65,
        '30': 95,
        '40': 125,
        '50': 155,
        '100': 290
    },

    bigtime: {
        '2': 8,
        '5': 18,
        '10': 32,
        '15': 45,
        '20': 58,
        '30': 85,
        '50': 135,
        '100': 260
    }
};


// ==========================================
// CUSTOMER: BUY DATA
// ==========================================

app.post('/buy-data', async (req, res) => {

    let client;

    try {

        client = await pool.connect();

        const { network, capacity, phone, customer } = req.body;

        if (!customer || !phone) {

            return res.status(400).json({
                status: 'error',
                message: 'Customer and phone number are required'
            });
        }

        const networkName = String(network || '').toLowerCase();
        const dataCapacity = String(capacity || '');

        const price = PRICES[networkName]?.[dataCapacity];

        if (!price) {

            return res.status(400).json({
                status: 'error',
                message: 'Invalid network or data capacity'
            });
        }

        await client.query('BEGIN');

        const customerName = String(customer).trim().toLowerCase();

        const result = await client.query(
            'SELECT * FROM users WHERE username = $1 FOR UPDATE',
            [customerName]
        );

        const user = result.rows[0];

        if (!user) {

            await client.query('ROLLBACK');

            return res.status(404).json({
                status: 'error',
                message: 'Please log in before purchasing'
            });
        }

        if (Number(user.balance) < price) {

            await client.query('ROLLBACK');

            return res.status(400).json({
                status: 'error',
                message: 'Insufficient wallet balance'
            });
        }

        const newBalance = Number(user.balance) - price;

        const order = {
            id: 'MF' + crypto.randomUUID(),
            item: networkName.toUpperCase() + ' ' + dataCapacity + 'GB',
            to: phone,
            amount: price,
            status: 'Pending',
            customer: user.display_name,
            time: new Date().toLocaleTimeString(),
            date: new Date().toLocaleString(),
            via: 'WEB'
        };

        const orders = [
            ...(user.orders || []),
            order
        ];

        await client.query(`
            UPDATE users
            SET balance = $1, orders = $2
            WHERE username = $3
        `, [
            newBalance,
            JSON.stringify(orders),
            customerName
        ]);

        await client.query('COMMIT');

        res.json({
            status: 'success',
            order_id: order.id,
            user: {
                ...formatUser(user),
                balance: newBalance,
                orders
            },
            message: 'Purchase received successfully'
        });

    } catch (error) {

        if (client) {
            await client.query('ROLLBACK').catch(() => {});
        }

        console.error('BUY ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: 'Purchase could not be completed'
        });

    } finally {

        if (client) {
            client.release();
        }
    }
});


// ==========================================
// CUSTOMER: CHECK BALANCE
// ==========================================

app.get('/balance', async (req, res) => {

    try {

        const user = await findUser(req.query.name);

        if (!user) {

            return res.status(404).json({
                status: 'error',
                message: 'User not found'
            });
        }

        res.json({
            status: 'success',
            balance: Number(user.balance)
        });

    } catch (error) {

        console.error('BALANCE ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: 'Could not retrieve balance'
        });
    }
});


// ==========================================
// API STATUS
// ==========================================

app.get('/', (req, res) => {

    res.json({
        status: 'ok',
        message: 'Mr Falcon API Running with PostgreSQL'
    });
});


// ==========================================
// START SERVER
// ==========================================

const PORT = process.env.PORT || 10000;

initializeDatabase()
    .then(() => {

        app.listen(PORT, () => {

            console.log(
                'Mr Falcon PostgreSQL API running on port ' + PORT
            );
        });

    })
    .catch(error => {

        console.error('DATABASE STARTUP ERROR:', error);

        process.exit(1);
    });
