import express from 'express';
import { readFile } from 'fs/promises';
const lodash = require('lodash');

export default class App {
  constructor(port) {
    this.port = port;
  }
}

export const VERSION = '1.0.0';

export function startServer(port) {
  const app = express();
  return app.listen(port);
}

export async function loadConfig(path) {
  const data = await readFile(path, 'utf8');
  return JSON.parse(data);
}

const helper = (x) => x * 2;

export { helper };

function internal() {
  if (true) {
    try {
      throw new Error('test');
    } catch (err) {
      console.error(err);
    }
  }
}

Promise.resolve().catch((err) => console.error(err));

module.exports = App;
