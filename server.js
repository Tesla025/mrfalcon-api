const express = require('express');
const cors = require('cors');
const app = express();
app.use(cors());
app.use(express.json());

const API_KEY = process.env.DATAMART_API_KEY || "YOUR_KEY_HERE";
const BASE = "https://datamartgh.shop/api";

app.get('/', (req,res)=>{ res.send('Mr Falcon API is running! - DataMart Connected'); });

app.get('/balance', async (req,res)=>{
  try {
    const controller = new AbortController();
    setTimeout(()=>controller.abort(), 8000);
    const r = await fetch(BASE + "/balance", {
      headers: { "Authorization": "Bearer " + API_KEY },
      signal: controller.signal
    });
    const text = await r.text();
    res.status(r.status).send(text);
  } catch(e){ res.status(500).json({ error: e.message }); }
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, ()=>console.log("Running DataMart on " + PORT));
