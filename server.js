app.get('/balance', async (req,res)=>{
  const bases = [
    "https://www.datamartgh.shop/api",
    "https://datamartgh.shop/api",
    "https://api.datamartgh.shop/api",
    "https://www.datamartgh.shop",
    "https://datamartgh.shop",
    "https://api.datamartgh.shop"
  ];
  const results = {};
  for (const b of bases) {
    try {
      const r = await fetch(b + "/balance", {
        headers: { "Authorization": "Bearer " + API_KEY }
      });
      results[b] = await r.text();
    } catch(e){ results[b] = "ERROR: " + e.message; }
  }
  res.json(results);
});
