const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors()); // Allow your website to call it
app.use(express.json());

app.get('/', (req,res)=>{ res.send('Mr Falcon API is running!'); });

// Real order endpoint - your website will call this
app.post('/buy-data', (req,res)=>{
  const { network, size, phone, customer } = req.body;
  console.log('NEW ORDER:', network, size, phone, customer);

  // For now, test mode - later we add real supplier here
  res.json({ 
    success: true, 
    message: `Order received: ${network} ${size} for ${phone}`,
    orderId: 'MF' + Math.floor(100000 + Math.random()*900000),
    status: 'Pending'
  });
});

app.get('/balance', (req,res)=>{
  res.json({ balance: 0, message: 'Connect supplier API to see real balance' });
});

app.listen(10000, ()=>{ console.log('Running'); });
