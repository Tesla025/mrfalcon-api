const express = require('express');
const app = express();
app.use(express.json());

app.get('/', (req,res)=>{ res.send('Mr Falcon API is running!'); });

app.post('/buy-data', async (req,res)=>{
  const { network, size, phone } = req.body;
  // For now, just test
  res.json({ success: true, message: `Order received: ${network} ${size} for ${phone}` });
});

app.listen(10000, ()=>{ console.log('Running'); });
