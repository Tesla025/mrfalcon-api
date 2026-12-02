const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));

// ==================================
// DATABASE STORAGE
// ==================================

const DATA_DIR = process.env.DATA_DIR || __dirname;

if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_FILE = path.join(DATA_DIR, 'database.json');

let database = {
    users: {},
    deposits: {}
};

try {
    if (fs.existsSync(DB_FILE)) {
        database = {
            ...database,
            ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
        };
    } else {
        // Import your existing users.json if available
        const oldFile = path.join(__dirname, 'users.json');

        if (fs.existsSync(oldFile)) {
            database.users = JSON.parse(
                fs.readFileSync(oldFile, 'utf8')
            );
        }
    }
} catch (error) {
    console.error('Database loading error:', error.message);
}

function saveDatabase() {
    const tempFile = DB_FILE + '.tmp';

    fs.writeFileSync(
        tempFile,
        JSON.stringify(database, null, 2)
    );

    fs.renameSync(tempFile, DB_FILE);
}

const users = database.users;
const deposits = database.deposits;

// ==================================
// ADMIN AUTHENTICATION
// ==================================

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

// ==================================
// HELPER FUNCTIONS
// ==================================

function findUser(customer) {
    return users[String(customer || '').trim().toLowerCase()];
}

function validAmount(amount) {
    return Number.isFinite(Number(amount)) &&
           Number(amount) > 0;
}

// ==================================
// CUSTOMER AUTHENTICATION
// ==================================

app.post('/auth', (req, res) => {
    const name = String(req.body.name || '').trim();
    const key = name.toLowerCase();
    const pin = String(req.body.pin || '').trim();

    if (!name || !pin) {
        return res.status(400).json({
            status: 'error',
            message: 'Enter name and PIN'
        });
    }

    if (!users[key]) {
        users[key] = {
            name,
            displayName: name,
            pin,
            balance: 0,
            orders: []
        };
    } else if (users[key].pin !== pin) {
        return res.status(401).json({
            status: 'error',
            message: 'Wrong PIN'
        });
    }

    saveDatabase();

    res.json({
        status: 'success',
        user: users[key]
    });
});

// ==================================
// GET CUSTOMER
// ==================================

app.get('/user', (req, res) => {
    const user = findUser(req.query.name);

    if (!user) {
        return res.status(404).json({
            status: 'error',
            message: 'User not found'
        });
    }

    res.json({
        status: 'success',
        user
    });
});

// ==================================
// ADMIN: GET ALL USERS
// ==================================

app.get('/admin/users', requireAdmin, (req, res) => {
    res.json({
        status: 'success',
        users: Object.values(users)
    });
});

// ==================================
// CUSTOMER: SUBMIT DEPOSIT
// ==================================

app.post('/deposit', (req, res) => {
    const customer = String(req.body.customer || '').trim();
    const txn = String(req.body.txn || '').trim();
    const amount = Number(req.body.amount);

    const user = findUser(customer);

    if (!user) {
        return res.status(404).json({
            status: 'error',
            message: 'Customer not found'
        });
    }

    if (!txn || !validAmount(amount)) {
        return res.status(400).json({
            status: 'error',
            message: 'Enter a valid amount and transaction reference'
        });
    }

    // Prevent duplicate transaction references
    const duplicate = Object.values(deposits).find(
        d => d.txn.toLowerCase() === txn.toLowerCase()
    );

    if (duplicate) {
        return res.status(409).json({
            status: 'error',
            message: 'This transaction reference has already been submitted'
        });
    }

    const id = 'DEP-' + crypto.randomUUID();

    const deposit = {
        id,
        customer: customer.toLowerCase(),
        customerName: user.displayName,
        amount,
        txn,
        status: 'pending',
        date: new Date().toISOString()
    };

    deposits[id] = deposit;

    user.orders.push({
        id,
        item: 'Wallet Deposit GH₵ ' + amount.toFixed(2),
        to: user.displayName,
        amount,
        status: 'Pending',
        txn,
        time: new Date().toLocaleTimeString(),
        date: new Date().toLocaleString()
    });

    saveDatabase();

    res.json({
        status: 'success',
        message: 'Deposit submitted for verification',
        deposit,
        user
    });
});

// ==================================
// ADMIN: VIEW PENDING DEPOSITS
// ==================================

app.get('/admin/deposits', requireAdmin, (req, res) => {
    res.json({
        status: 'success',
        deposits: Object.values(deposits)
    });
});

// ==================================
// ADMIN: APPROVE DEPOSIT
// ==================================

app.post('/admin/deposits/:id/approve', requireAdmin, (req, res) => {
    const deposit = deposits[req.params.id];

    if (!deposit) {
        return res.status(404).json({
            status: 'error',
            message: 'Deposit not found'
        });
    }

    if (deposit.status !== 'pending') {
        return res.status(409).json({
            status: 'error',
            message: 'This deposit has already been processed'
        });
    }

    const user = users[deposit.customer];

    if (!user) {
        return res.status(404).json({
            status: 'error',
            message: 'Customer account not found'
        });
    }

    // Credit the exact amount stored on the server.
    user.balance = Number(user.balance || 0) + deposit.amount;

    deposit.status = 'approved';
    deposit.approvedAt = new Date().toISOString();

    const order = user.orders.find(
        o => o.id === deposit.id || o.txn === deposit.txn
    );

    if (order) {
        order.status = 'Delivered';
    }

    saveDatabase();

    res.json({
        status: 'success',
        message: 'Deposit approved and wallet credited',
        deposit,
        user
    });
});

// ==================================
// ADMIN: REJECT DEPOSIT
// ==================================

app.post('/admin/deposits/:id/reject', requireAdmin, (req, res) => {
    const deposit = deposits[req.params.id];

    if (!deposit) {
        return res.status(404).json({
            status: 'error',
            message: 'Deposit not found'
        });
    }

    if (deposit.status !== 'pending') {
        return res.status(409).json({
            status: 'error',
            message: 'This deposit has already been processed'
        });
    }

    const user = users[deposit.customer];

    deposit.status = 'rejected';
    deposit.rejectedAt = new Date().toISOString();

    if (user) {
        const order = user.orders.find(
            o => o.id === deposit.id || o.txn === deposit.txn
        );

        if (order) {
            order.status = 'Failed';
        }
    }

    saveDatabase();

    res.json({
        status: 'success',
        message: 'Deposit rejected',
        deposit
    });
});

// ==================================
// DATA BUNDLE PRICES
// ==================================

const PRICES = {
    mtn: {
        '1': 4.5, '2': 9, '3': 12.5, '4': 17,
        '5': 21.5, '6': 25.8, '8': 34.4,
        '10': 43, '15': 64.5, '20': 84,
        '25': 105, '30': 126, '40': 168, '50': 210
    },

    telecel: {
        '2': 10, '5': 22, '10': 38, '15': 55, '20': 70
    },

    ishare: {
        '2': 9, '3': 13, '5': 20, '7': 28,
        '10': 35, '15': 50, '20': 65,
        '30': 95, '40': 125, '50': 155, '100': 290
    },

    bigtime: {
        '2': 8, '5': 18, '10': 32, '15': 45,
        '20': 58, '30': 85, '50': 135, '100': 260
    }
};

// ==================================
// BUY DATA
// ==================================

app.post('/buy-data', (req, res) => {
    try {
        const { network, capacity, phone, customer } = req.body;

        if (!customer || !phone) {
            return res.status(400).json({
                status: 'error',
                message: 'Customer and phone number are required'
            });
        }

        const user = findUser(customer);

        if (!user) {
            return res.status(404).json({
                status: 'error',
                message: 'Please log in before purchasing'
            });
        }

        const price = PRICES[String(network).toLowerCase()]?.[
            String(capacity)
        ];

        if (!price) {
            return res.status(400).json({
                status: 'error',
                message: 'Invalid network or data capacity'
            });
        }

        if (Number(user.balance) < price) {
            return res.status(400).json({
                status: 'error',
                message: 'Insufficient wallet balance'
            });
        }

        user.balance = Number(user.balance) - price;

        const order = {
            id: 'MF' + crypto.randomUUID(),
            item: network.toUpperCase() + ' ' + capacity + 'GB',
            to: phone,
            amount: price,
            status: 'Pending',
            customer: user.displayName,
            time: new Date().toLocaleTimeString(),
            date: new Date().toLocaleString(),
            via: 'WEB'
        };

        user.orders.push(order);

        saveDatabase();

        res.json({
            status: 'success',
            order_id: order.id,
            user,
            message: 'Purchase received successfully'
        });

    } catch (error) {
        console.error('BUY ERROR:', error);

        res.status(500).json({
            status: 'error',
            message: 'Purchase could not be completed'
        });
    }
});

// ==================================
// BALANCE
// ==================================

app.get('/balance', (req, res) => {
    res.json({ balance: 10.96 });
});

// ==================================
// API STATUS
// ==================================

app.get('/', (req, res) => {
    res.json({
        status: 'ok',
        message: 'Mr Falcon API Running'
    });
});

// ==================================
// START SERVER
// ==================================

const PORT = process.env.PORT || 10000;

app.listen(PORT, () => {
    console.log('Mr Falcon API running on port ' + PORT);
});
