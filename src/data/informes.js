// Análisis del informe mensual del presupuesto (Cherifs › Presupuesto anual › Por mes › Informe del mes).
// Se escribe a mano cada mes revisando los movimientos del banco: una entrada por mes ('AAAA-MM').
// Corto: una frase de resultado y 3–4 puntos. Formato: párrafos separados por una línea en blanco;
// las líneas que empiezan por "- " son una lista; **texto** va en negrita.
// Para justificar los sobrecostes: { analisis: `…`, motivos: { categoría: 'por qué' } }. La partida que
// se pasa y no tiene motivo sale en el informe como «pendiente de justificar».
export const INFORMES = {
  '2026-11': {
    motivos: {
      nominas: 'En noviembre se pagaron a la vez los materiales de octubre de los voluntarios, su manutención y transporte de noviembre, los materiales de Edu y un atraso de agosto (trabajos de Sigurd): 2.556 € además de las nóminas.',
      mantenimiento: 'Recibo de Best Control Facility (907,50 €), sin presupuesto este mes, más el arreglo del cierre de la entrada (145,20 €).',
    },
    analisis: `
**Resultado: −700 €, unos 3.165 € peor de lo previsto.** Ingresos un 12 % bajo el objetivo (12.424 €; un 22 % menos que en octubre) y 1.436 € más de pagos.

- **Sobrecostes (3.356 €):** nóminas y voluntarios (+2.155 €: se juntaron pagos de octubre, noviembre y un atraso de agosto) y mantenimiento (+903 €, recibo de Best Control Facility). Pequeños excesos en Visa, gestoría y Seguridad Social (~300 €).
- **Ahorro (1.295 €):** gatos, notaría, inventario, web y formación sin gasto. El dominio no es ahorro: se paga más adelante.
- **Pendiente:** falta el extracto de Rocoteca de noviembre; las cifras pueden cambiar al subirlo.
`,
  },
  '2026-10': `
**Resultado: +5.078 €, unos 4.000 € mejor de lo previsto.** Ingresos un 12 % por encima del objetivo (15.885 €; el TPV sube un 14 % sobre septiembre) y 2.300 € menos de pagos.

- **Sobrecostes (927 €):** puntuales. Lote de presas (+550 €), Seguridad Social (+160 €) y la devolución de una trimestral (211 €).
- **Ahorro (2.130 €):** sobre todo Socios (800 €), gatos, notaría y web sin gasto. Eurofer no es ahorro: su factura se cargó el 2 de noviembre.
- **Gastamos menos de lo previsto** en nóminas (−607 €) y comunidad (−235 €), igual que en septiembre: conviene bajar esas partidas en 2027.
- **Pendiente:** la devolución de IVA (1.000 €) aún no ha entrado y no aparece el pago del modelo 111. Confirmarlo con la gestoría.
`,
}
