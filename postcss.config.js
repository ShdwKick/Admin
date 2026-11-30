// Конфиг читает Node как CommonJS (в package.json нет "type": "module" —
// server.js и остальные серверные файлы тоже CommonJS).
module.exports = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
