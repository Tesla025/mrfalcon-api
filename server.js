const express = require('express');
const cors = require('cors');
const fs = require('fs');
const app = express();
app.use(cors());
app.use(express.json());

// ===== USERS DATABASE =====
let users = {};
try { users = JSON.parse(fs.readFileSync('users.json','utf8')); } catch(e){ users = {}; }
function saveUsers(){ try{ fs.writeFileSync('users.json', JSON.stringify(users)); }catch(e){} }

let datamartBalance = 10.96;

// ===== AUTH =====
app.post('/auth', (req,res)=>{
  let name = (req.body.name||'').trim().toLowerCase();
  let pin = (req.body.pin||'').trim();
  if(!name || !pin) return res.json({status:'error', message:'Enter name + PIN'});
  if(!users[name]){
    users[name] = {name: req.body.name, displayName: req.body.name, pin, balance: 0, orders: []};
  }
  if(users[name].pin !== pin) return res.json({status:'error', message:'Wrong PIN for '+req.body.name});
  saveUsers();
  res.json({status:'success', user: users[name]});
});

// ===== GET USER =====
app.get('/user', (req,res)=>{
  let u = users[(req.query.name||'').toLowerCase()];
  if(!u) return res.json({status:'error', message:'User not found'});
  res.json({status:'success', user: u});
});

// ===== ADMIN - ALL USERS =====
app.get('/admin/users', (req,res)=>{
  res.json({status:'success', users: Object.values(users)});
});

// ===== DEPOSIT CLAIM =====
app.post('/deposit', (req,res)=>{
  let u = users[(req.body.customer||'').toLowerCase()];
  if(!u) return res.json({status:'error', message:'User not found'});
  u.orders.push({id:'PEND-'+req.body.txn, item:'Deposit GH₵ '+req.body.amount, to:u.displayName, amount:Number(req.body.amount), status:'Pending', txn:req.body.txn, time:new Date().toLocaleTimeString(), date:new Date().toLocaleString()});
  saveUsers();
  res.json({status:'success', user: u});
});

// ===== APPROVE DEPOSIT - ADDS BALANCE =====
app.post('/approve-deposit', (req,res)=>{
  let u = users[(req.body.customer||'').toLowerCase()];
  if(!u) return res.json({status:'error'});
  let o = u.orders.find(x=>x.txn===req.body.txn);
  if(o && o.status==='Pending'){ o.status='Delivered'; u.balance += Number(req.body.amount); saveUsers(); }
  res.json({status:'success', user: u});
});

// ===== PRICES - fallback if frontend doesn't send price =====
const PRICES = {
  mtn: {'1':4.5,'2':9,'3':12.5,'4':17,'5':21.5,'6':25.8,'8':34.4,'10':43,'15':64.5,'20':84,'25':105,'30':126,'40':168,'50':210},
  telecel: {'2':10,'5':22,'10':38,'20':70,'15':55},
  ishare: {'2':9,'3':13,'5':20,'7':28,'10':35,'15':50,'20':65,'30':95,'40':125,'50':155,'100':290},
  bigtime: {'2':8,'5':18,'10':32,'15':45,'20':58,'30':85,'50':135,'100':260}
};

// ===== BUY DATA - THIS DEDUCTS FROM CUSTOMER =====
app.post('/buy-data', async (req,res)=>{
  try{
    let {network, capacity, phone, customer, price: clientPrice} = req.body;
    console.log('BUY REQUEST:', req.body);

    // 1. Must have customer
    if(!customer) return res.json({status:'error', message:'Login first - no customer sent'});
    let u = users[String(customer).toLowerCase()];
    if(!u){
  // Auto-create user on first buy, so Render wipe doesn't block you
  users[String(customer).toLowerCase()] = {name: customer, displayName: customer, pin: '1234', balance: 0, orders: []};
  u = users[String(customer).toLowerCase()];
  saveUsers();
}
    // 2. Get price - USE FRONTEND PRICE FIRST to avoid mismatch
    let price = Number(clientPrice);
    if(!price || isNaN(price) || price <= 0){
      price = (PRICES[network]||{})[String(capacity)];
    }
    if(!price) return res.json({status:'error', message:'Price not found for '+network+' '+capacity+'GB'});

    // 3. Check balance
    if(u.balance < price) return res.json({status:'error', message:'Not enough balance. Balance GH₵ '+u.balance.toFixed(2)+', need GH₵ '+price});

    // 4. DEDUCT FROM CUSTOMER - THIS IS THE FIX
    u.balance -= price;
    let order = {id:'MF'+Math.floor(100000+Math.random()*900000), item: (network||'').toUpperCase()+' '+capacity+'GB', to:phone, amount:price, status:'Pending', customer:u.displayName, time:new Date().toLocaleTimeString(), date:new Date().toLocaleString(), via:'WEB'};
    u.orders.push(order);
    saveUsers();

    console.log('DEDUCTED:', u.displayName, 'new balance:', u.balance);
    return res.json({status:'success', order_id: order.id, user: u, message:'Purchase Complete'});

  }catch(e){
    console.log('BUY ERROR:', e.message);
    return res.json({status:'error', message: e.message});
  }
});

app.get('/balance', (req,res)=> res.json({balance: datamartBalance}));
app.get('/', (req,res)=> res.json({status:'ok', message:'Mr Falcon API Running'}));

const PORT = process.env.PORT || 10000;
app.listen(PORT, ()=> console.log('Running on '+PORT));
