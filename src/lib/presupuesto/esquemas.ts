/**
 * Validation of the transport and equipment-cost JSON (same shape as the
 * app's "tr" and "eq" objects, see calculo.ts). Used for edits and imports.
 * Only zod: tested with `node --test`.
 */
import { z } from 'zod'

/* Transport and equipment hourly cost: same shape as the app's "tr" and "eq" objects (see calculo.ts). */
const cifra = z.number().finite().nullable().optional()
const idCorto = z.string().max(64)
const codigo = z.string().max(40)
const punto = z.object({ lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180) })
const operarios = z.array(z.object({ c: codigo, n: cifra })).max(20).optional()

export const equipoSchema = z.object({
  usd: cifra, hp: cifra, vu: cifra, gas: cifra, ace: cifra, rr: cifra, otros: cifra,
  seg: z.boolean().optional(), auto: z.boolean().optional(), ref: z.string().max(300).optional(), pManual: cifra,
  ops: operarios,
})

export const transporteSchema = z.object({
  obra: punto.nullable().optional(),
  gasoil: cifra, aceite: cifra, hd: cifra, vu: cifra, int: cifra, ha: cifra, seg: cifra,
  ac: codigo.optional(),
  veh: z
    .array(
      z.object({
        id: idCorto, d: z.string().max(200).optional(),
        capT: cifra, capM3: cifra, hp: cifra, usd: cifra, kmd: cifra, gas: cifra, ace: cifra,
        cub: cifra, pcub: cifra, vcub: cifra, rr: cifra, ops: operarios,
      })
    )
    .max(50)
    .optional(),
  rutas: z
    .array(
      z.object({
        id: idCorto, d: z.string().max(200).optional(), o: punto.nullable().optional(),
        km: cifra, kmRuta: cifra, kmRecta: cifra, fuente: z.string().max(20).optional(),
        geo: z.array(z.tuple([z.number().finite(), z.number().finite()])).max(1000).nullable().optional(),
      })
    )
    .max(100)
    .optional(),
  links: z
    .array(
      z.object({
        id: idCorto, c: codigo, ruta: idCorto.optional(), veh: idCorto.optional(),
        modo: z.enum(['carga', 'viajes']).optional(), carga: cifra, viajes: cifra,
        iv: z.boolean().optional(), acopio: cifra, perd: cifra, auto: z.boolean().optional(),
      })
    )
    .max(500)
    .optional(),
})

