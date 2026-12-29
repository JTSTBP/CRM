module.exports = connection => async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    if (connection.readyState === 1) {
      await connection.db.command({ ping: 1 }, { timeoutMS: 2500 });
      return res.status(200).json({ ready: true });
    }
  } catch {
    // Keep database connection details out of health responses.
  }
  return res.status(503).json({ ready: false });
};
