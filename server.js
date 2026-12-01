const express = require('express');
const cors = require('cors');
const app = express();
app.use(cors());
app.use(express.json());

const API_KEY = process.env.DATAMART_API_KEY;
const BASE = "https://api.datamartgh.shop/api";

app.get('/', (req,res)=>{ res.send('Mr Falcon API is running! - DataMart Connected'); });

app.get('/balance', async (req,res)=>{
  if(!API_KEY) return res.json({ error: "No API key in Render" });
  try {
    const r = await fetch(BASE + "/balance", {
      headers: { "Authorization": "Bearer " + API_KEY, "Content-Type": "application/json" }
    });
    const txt = await r.text();
    res.send(txt);
  } catch(e){ res.json({ error: e.message }); }
});

app.post('/buy-data', async (req,res)=>{
  const { network, size, phone } = req.body;
  try {
    const r = await fetch(BASE + "/buy", {
      method: "POST",
      headers: { "Authorization": "Bearer " + API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ network: network?.toLowerCase(), phone, size, plan: size })
    });
    res.send(await r.text());
  } catch(e){ res.json({ success: false, error: e.message }); }
});

app.get('/packages', async (req,res)=>{
  try {
    const r = await fetch(BASE + "/packages", { headers: { "Authorization": "Bearer " + API_KEY } });
    res.send(await r.text());
  } catch(e){ res.json({ error: e.message }); }
});

app.listen(10000, ()=>{ console.log('Running DataMart'); });
