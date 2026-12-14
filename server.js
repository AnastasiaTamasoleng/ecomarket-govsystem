require("dotenv").config();

const { createApp } = require("./src/app");

const app = createApp();
const port = Number(process.env.PORT) || 3000;

if (require.main === module) {
  app.listen(port, () => console.log(`EcoMarket listening on port ${port}`));
}

module.exports = app;
