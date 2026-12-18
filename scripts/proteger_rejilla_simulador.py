#!/usr/bin/env python3
"""Recorta la rejilla del simulador antes de publicarla: probabilidades en pasos
del 5 % y metales con seudonimo.

Que problema resuelve
---------------------
`web/public/data/simulator_grid.json` es un fichero publico: cualquiera puede
descargarlo sin pasar por la pantalla. Con las probabilidades a 1/255 de
resolucion y el nombre real de cada metal, el fichero entero es una tabla de
consulta del modelo: que metal, a que temperatura, con cuanto modulador, da
fase cristalina. Eso es resultado de laboratorio sin publicar.

Por eso el recorte se hace **en los datos**, no en la pantalla. Redondear solo
al pintar dejaria los valores exactos a un clic de "ver codigo fuente".

Que se recorta, y por que asi
-----------------------------
1. **Probabilidades a pasos del 5 %.** Se guarda cada clase como un entero de
   0 a 20 (veintavos). El reparto usa el metodo del *mayor resto*: se redondea
   hacia abajo y los veintavos que faltan para llegar a 20 van a las clases con
   mayor parte decimal. Asi las tres siempre suman exactamente 100 %. Redondear
   cada una por su lado daria repartos de 95 % o 105 %, que en pantalla parecen
   un error. La tendencia (que condicion favorece que clase) se sigue viendo;
   lo que desaparece es la cifra fina que permitiria reconstruir el modelo.
2. **Metales con seudonimo y en orden barajado.** "Metal A" ... "Metal K". Si
   solo se cambiara el nombre manteniendo el orden alfabetico real (Bi, Ca,
   Ce...), "Metal A" seria Bi para cualquiera que lea este script, que es
   publico. Por eso se baraja tambien el eje de los datos, con azar del sistema
   (`secrets`), no con una semilla fija que se pudiera repetir. La clave
   seudonimo -> metal real se guarda en `_lab/archivo/`, que no se publica.

Uso
---
    python scripts/proteger_rejilla_simulador.py   # recorta el JSON ya generado

`build_simulator_grid.py` llama a `proteger()` al final, asi que una rejilla
regenerada sale ya recortada. Aplicarlo dos veces no hace dano: si el fichero
ya esta recortado (`encoding` lo dice), no hace nada.
"""

from __future__ import annotations

import base64
import json
import secrets
import string
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
GRID = ROOT / "web" / "public" / "data" / "simulator_grid.json"
CLAVE = ROOT / "_lab" / "archivo" / "simulator_metal_key.json"

PASOS = 20  # veintavos: pasos del 5 %
ENCODING = "uint8 probabilities in steps of 5 % (0-20 per class, sum 20), 3 per cell, base64, C order"


def a_veintavos(proba: np.ndarray) -> np.ndarray:
    """Probabilidades (n, 3) -> enteros 0..20 que suman 20 en cada fila (mayor resto)."""
    proba = proba / proba.sum(axis=1, keepdims=True)
    escala = proba * PASOS
    base = np.floor(escala).astype(int)
    faltan = PASOS - base.sum(axis=1)
    resto = escala - base
    # Para cada fila, sumar 1 a las `faltan` clases con mayor resto.
    orden = np.argsort(-resto, axis=1)
    for k in range(proba.shape[1]):
        filas = faltan > k
        base[filas, orden[filas, k]] += 1
    return base.astype(np.uint8)


def proteger(payload: dict, proba: np.ndarray) -> tuple[dict, dict]:
    """Devuelve (payload recortado, clave seudonimo->metal).

    `proba` tiene forma (celdas, 3) en orden C con el metal como primer eje.
    """
    metales = list(payload["metals"])
    n = len(metales)
    if n > len(string.ascii_uppercase):
        raise ValueError("mas metales que letras para seudonimos")

    q = a_veintavos(proba).reshape(n, -1, 3)

    orden = list(range(n))
    secrets.SystemRandom().shuffle(orden)
    q = q[orden]
    nombres = ["Metal %s" % string.ascii_uppercase[i] for i in range(n)]
    clave = {nombres[i]: metales[j] for i, j in enumerate(orden)}

    nuevo = dict(payload)
    nuevo["metals"] = nombres
    nuevo["encoding"] = ENCODING
    nuevo["data"] = base64.b64encode(q.tobytes()).decode("ascii")
    return nuevo, clave


def guardar_clave(clave: dict, modelo: str) -> None:
    CLAVE.parent.mkdir(parents=True, exist_ok=True)
    CLAVE.write_text(
        json.dumps({"model": modelo, "pseudonym_to_metal": clave}, indent=1, ensure_ascii=False),
        encoding="utf-8",
    )


def main() -> int:
    payload = json.loads(GRID.read_text(encoding="utf-8"))
    if payload.get("encoding") == ENCODING:
        print("%s ya esta recortado; no se toca." % GRID.relative_to(ROOT))
        return 0

    crudo = np.frombuffer(base64.b64decode(payload["data"]), dtype=np.uint8)
    proba = crudo.reshape(-1, 3).astype(float)
    proba[proba.sum(axis=1) == 0] = 1.0  # celda vacia: reparto uniforme, no division por cero

    nuevo, clave = proteger(payload, proba)
    GRID.write_text(json.dumps(nuevo, separators=(",", ":")), encoding="utf-8")
    guardar_clave(clave, payload["model"])

    antes = proba / proba.sum(axis=1, keepdims=True)
    despues = a_veintavos(proba) / PASOS
    print("recortado %s: %d celdas" % (GRID.relative_to(ROOT), len(proba)))
    print("  error maximo por clase: %.1f puntos" % (100 * np.abs(antes - despues).max()))
    print("  clase ganadora cambia en %.1f %% de las celdas"
          % (100 * (antes.argmax(1) != despues.argmax(1)).mean()))
    print("  clave guardada en %s (privado)" % CLAVE.relative_to(ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
