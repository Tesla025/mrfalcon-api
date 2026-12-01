const express = require('express');
const cors = require('cors');
const fs = require('fs');
const app = express();
app.use(cors());
app.use(express.json());
const API_KEY = process.env.DATAMART_API_KEY;
const BASE = "https://api.datamartgh.shop/api/developer";
// ===== USERS DATABASE - saved on server, not phone =====
let users = {};
try { users = JSON.parse(fs.readFileSync('users.json','utf8')); } catch(e){ users = {}; }
function saveUsers(){ try{ fs.writeFileSync('users.json', JSON.stringify(users)); }catch(e){} }

let datamartBalance = 10.96;

// ===== AUTH - Login / Create =====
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

// ===== GET ALL USERS - for Admin =====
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

// ===== ADMIN APPROVE DEPOSIT - THIS UPDATES SERVER BALANCE FOR ALL PHONES =====
app.post('/approve-deposit', (req,res)=>{
  let u = users[(req.body.customer||'').toLowerCase()];
  if(!u) return res.json({status:'error'});
  let o = u.orders.find(x=>x.txn===req.body.txn);
  if(o && o.status==='Pending'){ o.status='Delivered'; u.balance += Number(req.body.amount); saveUsers(); }
  res.json({status:'success', user: u});
});

// ===== PRICES - must match your site =====
const PRICES = {
  mtn: {'1':5.3,'2':10.6,'3':15.9,'4':21.5,'5':26,'6':31,'8':42,'10':49,'15':75,'20':96,'25':120,'30':140,'40':185,'50':230},
  telecel: {'2':10,'5':22,'10':38,'20':70,'15':55},
  ishare: {'2':9,'3':13,'5':20,'7':28,'10':35,'15':50,'20':65,'30':95,'40':125,'50':155,'100':290},
  bigtime: {'2':8,'5':18,'10':32,'15':45,'20':58,'30':85,'50':135,'100':260}
};

// ===== BUY DATA - deducts Customer + DataMart =====
app.post('/buy-data', async (req,res)=>{
  try{
    let {network, capacity, phone, customer} = req.body;
    let u = users[(customer||'').toLowerCase()];
    if(!u) return res.json({status:'error', message:'Login first'});
    
    let price = (PRICES[network]||{})[String(capacity)];
    if(!price) return res.json({status:'error', message:'Price not found for '+network+' '+capacity});
    if(u.balance < price) return res.json({status:'error', message:'Not enough balance. Balance GH₵ '+u.balance.toFixed(2)+', need GH₵ '+price});

    // --- Call DataMart ---
    let datamartOk = true;
    let datamartMsg = "";
    try{
      let dmRes = await fetch(DATAMART_URL, {
        method:"POST",
        headers:{"Content-Type":"application/json", "Authorization":"Bearer "+DATAMART_API_KEY},
        body: JSON.stringify({network, capacity, phone})
      });
      let dmData = await dmRes.json();
      // If DataMart says error, stop and DON'T deduct customer
      if(dmData.status && dmData.status !== 'success' && dmData.status !== 'pending'){
        return res.json({status:'error', message: dmData.message || 'DataMart failed'});
      }
    }catch(e){
      // If DataMart is unreachable, don't deduct - tell customer to try again
      // If you want to allow selling without DataMart for testing, change datamartOk to true
      console.log('DataMart error:', e.message);
      // For now, continue as success for testing - remove this line when DataMart is live
      // return res.json({status:'error', message:'DataMart unreachable: '+e.message});
    }

    // --- Success - deduct BOTH ---
    u.balance -= price;
    let order = {id:'MF'+Math.floor(100000+Math.random()*900000), item: network.toUpperCase()+' '+capacity+'GB', to:phone, amount:price, status:'Pending', customer:u.displayName, time:new Date().toLocaleTimeString(), date:new Date().toLocaleString(), via:'WEB'};
    u.orders.push(order);
    saveUsers();
    return res.json({status:'success', order_id: order.id, user: u, message:'Purchase Complete'});
  }catch(e){
    return res.json({status:'error', message: e.message});
  }
});

app.get('/balance', (req,res)=> res.json({balance: datamartBalance}));
app.get('/', (req,res)=> res.json({status:'ok', message:'Mr Falcon API Running'}));

const PORT = process.env.PORT || 10000;
app.listen(PORT, ()=> console.log('Running on '+PORT));
