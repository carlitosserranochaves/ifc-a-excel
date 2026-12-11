/* Reglas de codificación automática: con ellas la app pone Cuenta_Control, ID_Actividad, OmniClass y PUC
   a un IFC que llega SIN códigos. Se revisan de arriba hacia abajo y gana la PRIMERA que cumple.
   Campos (vacío = cualquiera; varias opciones separadas con |, sin distinguir mayúsculas):
   - entidad: clase IFC del elemento (las partes de una escalera cuentan como IfcStair y las de un IfcRoof como IfcRoof).
   - tipo: texto que debe aparecer en el nombre del tipo de Revit (Familia:Tipo). Acepta expresiones regulares.
   - material: texto que debe aparecer en el nombre del material.
   - cota: condición de altura medida en la geometría real:
       cimentacion   = el elemento termina por debajo de la cota superior de N0
       contrapiso    = termina hasta 0,20 m por encima de la cota superior de N0
       cubierta      = arranca en la cubierta liviana (último nivel de la hoja Niveles)
       toca_cubierta = arranca en la cubierta liviana o sobresale 0,25 m dentro de ella
   - elem: ID_Elemento de la hoja Elementos (ZAP, PED, VCI, DAD, MUR, CTP, COL, VAE, PLA, ESC, CUL, VAM, CUB).
   - nivel: N0…N7 fijo, "tope" (nivel según la cota superior) o "base" (según la cota inferior).
   Con elem + nivel se forma la cuenta CC-<nivel>-<elem>; la actividad, OmniClass y PUC salen del Excel. */
window.REGLAS_CODIFICACION = [
  { entidad: 'IfcStair|IfcStairFlight|IfcRamp|IfcRampFlight', tipo: '', material: '', cota: '', elem: 'ESC', nivel: 'base', nota: 'Escaleras y rampas, por el piso donde arrancan' },
  { entidad: '', tipo: 'ESCALERA|STAIR|ZANCA|DESCANSILLO', material: '', cota: '', elem: 'ESC', nivel: 'base', nota: 'Cualquier elemento con tipo de escalera' },
  { entidad: 'IfcFooting', tipo: '', material: '', cota: '', elem: 'ZAP', nivel: 'N0', nota: 'Zapatas' },
  { entidad: 'IfcRoof', tipo: '', material: '', cota: '', elem: 'CUB', nivel: 'N7', nota: 'Cubierta hecha con la herramienta Cubierta de Revit' },
  { entidad: 'IfcWall', tipo: '', material: '', cota: 'cubierta', elem: 'CUL', nivel: 'N7', nota: 'Muros que arrancan en la cubierta liviana: culatas' },
  { entidad: 'IfcWall', tipo: 'CULATA', material: '', cota: '', elem: 'CUL', nivel: 'N7', nota: 'Muros con tipo culata' },
  { entidad: 'IfcWall', tipo: '', material: '', cota: '', elem: 'MUR', nivel: 'N0', nota: 'Los demás muros: muro de contención' },
  { entidad: 'IfcColumn', tipo: '', material: '', cota: 'cubierta', elem: 'VAM', nivel: 'N7', nota: 'Columnetas de amarre en la cubierta liviana' },
  { entidad: 'IfcColumn', tipo: 'C-1A\\b', material: '', cota: '', elem: 'DAD', nivel: 'N0', nota: 'Dados c-1a' },
  { entidad: 'IfcColumn', tipo: 'C-1\\b', material: '', cota: '', elem: 'PED', nivel: 'N0', nota: 'Pedestales C-1' },
  { entidad: 'IfcColumn', tipo: '', material: '', cota: 'cimentacion', elem: 'PED', nivel: 'N0', nota: 'Columnas que terminan en la cimentación' },
  { entidad: 'IfcColumn', tipo: '', material: '', cota: '', elem: 'COL', nivel: 'tope', nota: 'Columnas, por el piso donde terminan' },
  { entidad: 'IfcBeam|IfcMember', tipo: '', material: '', cota: 'cubierta', elem: 'VAM', nivel: 'N7', nota: 'Vigas en la cubierta liviana' },
  { entidad: 'IfcBeam|IfcMember', tipo: 'VAM|AMARRE', material: '', cota: '', elem: 'VAM', nivel: 'N7', nota: 'Vigas de amarre por tipo' },
  { entidad: 'IfcBeam|IfcMember', tipo: '', material: '', cota: 'cimentacion', elem: 'VCI', nivel: 'N0', nota: 'Vigas de cimiento' },
  { entidad: 'IfcBeam|IfcMember', tipo: 'VGTA|VIGUETA', material: '', cota: '', elem: 'PLA', nivel: 'tope', nota: 'Viguetas: van con la placa aligerada' },
  { entidad: 'IfcBeam|IfcMember', tipo: '', material: '', cota: '', elem: 'VAE', nivel: 'tope', nota: 'Vigas aéreas, por la placa que cargan' },
  { entidad: 'IfcSlab', tipo: '', material: '', cota: 'toca_cubierta', elem: 'CUB', nivel: 'N7', nota: 'Losas en la cubierta liviana' },
  { entidad: 'IfcSlab', tipo: 'TEJA|DOS AGUAS|INCLINAD', material: '', cota: '', elem: 'CUB', nivel: 'N7', nota: 'Losas inclinadas o de teja' },
  { entidad: 'IfcSlab', tipo: '', material: '', cota: 'contrapiso', elem: 'CTP', nivel: 'N1', nota: 'Losa sobre el terreno: contrapiso' },
  { entidad: 'IfcSlab', tipo: '', material: '', cota: '', elem: 'PLA', nivel: 'tope', nota: 'Placas de entrepiso, por su cota superior' }
];
if (typeof module !== 'undefined') module.exports = window.REGLAS_CODIFICACION;
