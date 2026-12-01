const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const app = express();
app.use(cors());
app.use(express.json());

const API_KEY = process.env.DATAMART_API_KEY;
const BASE = "https://api.datamartgh.shop/api/developer";

app.get('/', (req,res)=>{ res.send('Mr Falcon API is running! - DataMart Connected'); });

app.get('/balance', async (req,res)=>{
  try {
    const r = await fetch(BASE + "/balance", { headers: { "Content-Type": "application/json", "X-API-Key": API_KEY } });
    res.status(r.status).send(await r.text());
  } catch(e){ res.status(500).json({ error: e.message }); }
});

app.post('/buy-data', async (req,res)=>{
  try {
    let { network, capacity, phone } = req.body;
    // Map your site names to DataMart names
    let map = { mtn: "YELLO", yello: "YELLO", telecel: "TELECEL", airteltigo: "AT_PREMIUM", at: "AT_PREMIUM", airtel: "AT_PREMIUM" };
    let dmNetwork = map[String(network).toLowerCase()] || network;
    let dmCapacity = String(capacity).replace(/[^0-9.]/g, "");

    const r = await fetch(BASE + "/purchase", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": API_KEY, "X-Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ phoneNumber: phone, network: dmNetwork, capacity: dmCapacity, gateway: "wallet" })
    });
    const text = await r.text();
    res.status(r.status).send(text);
  } catch(e){ res.status(500).json({ error: e.message }); }
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, ()=>console.log("Running on " + PORT));
