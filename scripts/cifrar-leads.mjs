#!/usr/bin/env node
// Convierte leads.csv en el archivo de datos cifrado que usa la app
// (docs/data/leads.json.enc).
//
// El repo es público: por eso los leads (nombres y teléfonos) se suben
// cifrados con AES-256-GCM. La clave NO se guarda en el repo: viaja en el
// link de la app, después del "#k=" (esa parte nunca se envía al servidor).
//
// Uso:
//   node scripts/cifrar-leads.mjs ruta/a/leads.csv            -> genera clave nueva
//   LEADS_KEY=<clave> node scripts/cifrar-leads.mjs leads.csv -> reusa la clave del link
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createCipheriv } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const salida = join(raiz, 'docs', 'data', 'leads.json.enc');

const rutaCsv = process.argv[2];
if (!rutaCsv) {
  console.error('Uso: node scripts/cifrar-leads.mjs ruta/a/leads.csv');
  process.exit(1);
}

// Parser CSV mínimo (RFC 4180): comillas, comas dentro de comillas, CRLF.
function parseCsv(texto) {
  const filas = [];
  let fila = [];
  let campo = '';
  let enComillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (enComillas) {
      if (c === '"') {
        if (texto[i + 1] === '"') { campo += '"'; i++; }
        else enComillas = false;
      } else campo += c;
    } else if (c === '"') enComillas = true;
    else if (c === ',') { fila.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(campo); campo = '';
      if (fila.some((v) => v !== '')) filas.push(fila);
      fila = [];
    } else campo += c;
  }
  if (campo !== '' || fila.length) { fila.push(campo); if (fila.some((v) => v !== '')) filas.push(fila); }
  return filas;
}

const texto = readFileSync(rutaCsv, 'utf8').replace(/^﻿/, '');
const [encabezado, ...filas] = parseCsv(texto);
const columnas = encabezado.map((c) => c.trim().toLowerCase());
const idx = (nombre) => {
  const i = columnas.indexOf(nombre);
  if (i < 0) throw new Error(`Falta la columna "${nombre}" en el CSV`);
  return i;
};
const [iTel, iNom, iCiu, iProv, iTc] = ['telefono', 'nombre', 'ciudad', 'provincia', 'tc'].map(idx);

const vistos = new Set();
const leads = [];
for (const f of filas) {
  const tel = (f[iTel] || '').replace(/\D/g, '');
  if (!tel || vistos.has(tel)) continue;
  vistos.add(tel);
  leads.push([
    tel,
    (f[iNom] || '').trim(),
    (f[iCiu] || '').trim(),
    (f[iProv] || '').trim(),
    (f[iTc] || '').trim().toUpperCase() === 'SI' ? 1 : 0,
  ]);
}

const datos = {
  version: 1,
  generado: new Date().toISOString(),
  campos: ['telefono', 'nombre', 'ciudad', 'provincia', 'tc'],
  leads,
};

const claveB64 = process.env.LEADS_KEY || randomBytes(32).toString('base64url');
const clave = Buffer.from(claveB64, 'base64url');
if (clave.length !== 32) throw new Error('LEADS_KEY tiene que ser una clave de 32 bytes en base64url');

const iv = randomBytes(12);
const cifrador = createCipheriv('aes-256-gcm', clave, iv);
const cifrado = Buffer.concat([cifrador.update(gzipSync(JSON.stringify(datos), { level: 9 })), cifrador.final()]);
// Formato: IV (12 bytes) + texto cifrado + tag GCM (16 bytes), como lo espera WebCrypto.
mkdirSync(dirname(salida), { recursive: true });
writeFileSync(salida, Buffer.concat([iv, cifrado, cifrador.getAuthTag()]));

console.error(`OK: ${leads.length} leads -> ${salida}`);
if (!process.env.LEADS_KEY) console.log(claveB64);
