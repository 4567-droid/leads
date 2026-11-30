# Leads: CRM simple para el celular

App web estática (HTML + CSS + JS, sin servidor ni base de datos) para trabajar los leads desde el celular.

- `docs/`: la app que se publica (`index.html`, `app.js`, `styles.css`).
- `docs/data/leads.json.enc`: los 1.817 leads de `leads.csv`, **cifrados** (AES-256-GCM).
- `scripts/cifrar-leads.mjs`: convierte `leads.csv` en ese archivo cifrado.

## Por qué los leads están cifrados

El repo es público. Para no exponer nombres y teléfonos, los datos se suben cifrados. La clave no está en el repo:
va en el link de la app, después de `#k=`. Esa parte del link nunca se envía al servidor. La primera vez que abrís
el link, la app guarda la clave en el celular.

## Dónde se guarda lo que marcás

En el navegador del celular (`localStorage`). Desde **Respaldo** podés:

- **Exportar respaldo**: descarga un `.json` con todos los contactos marcados (y la clave para abrir los leads).
- **Importar respaldo**: suma los contactos del archivo a los que ya tenés, sin borrar nada. Sirve para pasar todo a otro celular.

## Actualizar los leads

```sh
LEADS_KEY=<clave del link> node scripts/cifrar-leads.mjs ruta/a/leads.csv
```

Si usás la misma clave, el link sigue funcionando. Los contactos marcados se asocian por número de teléfono.
Nunca subas el `.csv` al repo: el `.gitignore` lo bloquea.
