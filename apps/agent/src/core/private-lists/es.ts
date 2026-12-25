// How private matters are said in Spanish (private-words.ts). Lower case, no accents.
import type { PrivateWords } from "../languages/shared";

/** "Without", "don't" and "according to" in the three languages: the list of one is tried on a message in the other too. */
export const LEFT_OUT = "sin|sem|senza|nao|non|nunca|jamais|jamas|mai|excepto|exceto|eccetto|tranne|salvo|menos|no (?:l[eoa]s?|me|se|te|\\p{L}{3,}(?:es|as)|(?:mande|envie|ponga|incluya|publique|comparta|diga|pase|escriba|copie)n?)";
export const LOOKED_UP = "(?:segun|segundo|secondo|conforme|usando|desde|en base a|com base em|in base a\\p{L}*) (?:\\p{L}+ )?\\p{L}+|(?:cuando|quando|porque|perche|para que|affinche|despues de|depois de|una vez que|assim que|appena|dopo) .*";

export const private_: PrivateWords = {
  matters: {
    health: "dentistas?|odontolog\\p{L}*|ortodon\\p{L}*|(?:cita|revision|consulta|prueba|baja|informe|parte|historia|historial)s? medic[oa]s?|medic[oa]s?|doctora|cirugias?|cirujan[oa]s?|quirofano|psicolog[oa]s?|psicoterap\\p{L}*|psiquiatr\\p{L}*|terapeutas?|fisioterap\\p{L}*|ginecolog\\p{L}*|dermatolog\\p{L}*|oncolog[oai]\\p{L}*|cardiolog\\p{L}*|urolog\\p{L}*|pediatras?|oftalmolog\\p{L}*|analisis (?:de sangre|clinicos?)|ecografias?|radiografias?|resonancia magnetica|biopsias?|colonoscopia|quimioterapia|quimio|radioterapia|embaraz(?:o|ada)|aborto|medicacion|medicamentos?|receta medica|antidepresivos?|depresion|tumor(?:es)?|diagnosticos?|baja (?:laboral|por enfermedad|por depresion|maternal)|fecundacion in vitro",
    pay: "nominas|mi nomina|recibo de (?:la )?nomina|sueldos?|salarios?|salarial(?:es)?|hipotecas?|hipotecari[oa]s?|prestamos?(?! (?:mucha |especial |poca )?(?:atencion|servicios?|apoyo|ayuda|soporte)(?!\\p{L}))|deudas?(?! tecnica)|numeros rojos|bancarrota|embargo (?:de|del) (?:la )?(?:nomina|cuenta|casa|sueldo)|morosidad",
    law: "abogad[oa]s?|divorci[oa]s?|divorciar\\p{L}*|custodia (?:compartida|de (?:l[oa]s|mis?) (?:hij|nin)\\p{L}*)|pension (?:alimenticia|de alimentos)|vista (?:judicial|oral)|citacion judicial|demanda judicial|herencias?|testamento|orden de alejamiento|solicitud de (?:visado|visa|asilo)|tramite de (?:visado|visa)",
    job: "entrevistas? (?:de trabajo|laboral(?:es)?|en(?! (?:l[ao]s?|el|vivo|directo|video|profundidad|linea|persona|remoto|ingles)(?!\\p{L})))|ofertas? de (?:trabajo|empleo)|mi (?:renuncia|dimision)|cartas? de (?:renuncia|dimision|despido)|dimision|(?<!me )despidos?|despedido|finiquito|periodo de preaviso|cazatalentos|desempleo",
    home: "entierro|velatorio|tanatorio|sepelio|funeraria|terapia de pareja|ruptura de pareja|separacion matrimonial",
  },
  loose: "despidos?|medic[oa]s?|doctora|diagnosticos?|historia(?:l|s|les)? medic[oa]s?|informes? medicos?|herencias?|quirofano",
  secret: "contrasen(?:i)?as?(?: (?:del? )?(?:wi-?fi|e-?mail|correo))?(?!\\s+(?:del? )?(?:wi-?fi|e-?mail))|clave (?:de acceso|del? (?:la )?(?:wifi|puerta|alarma|portal))|codigo (?:de(?:l| la)? )?(?:acceso|puerta|alarma|portal)|pin",
  plain: "el la los las lo un una unos unas y e o u de del al a en con sin por para mi mis tu tus su sus que se es no reunion reuniones cita citas llamada junta evento eventos encuentro plan planes planificacion revision semanal semanales diario diaria mensual equipo proyecto actualizacion notas nota informe tarea tareas lanzamiento diseno demo trabajo taller preparacion preparar borrador documento documentos lista listas ideas idea nuevo nueva nuevos nuevas viejo primera primer primero ultima ultimo proxima proximo siguiente hoy manana pasado semana mes ano dia tarde noche mediodia lunes martes miercoles jueves viernes sabado domingo enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre noviembre diciembre comida almuerzo desayuno cena cafe descanso pausa recordatorio foco tiempo ocupado libre privado personal factura facturas pago pagos compra compras supermercado transporte otros otro varios casa oficina alquiler viaje viajes vacaciones vuelo tren hotel hora horas seguimiento sesion arranque retrospectiva planning",
  passOn: "pon(?:er|gas?|l[eo]s?|me)?|(?:publi[cq]|compart|envi|mand|reenvi|escrib|copi|peg|anad|agreg|incluy|inclu|adjunt|rellen|complet|muestr|muev)\\p{L}*|pas(?:ar?|e|a?l[eo]s?|a?selo)|cuent(?:ale|ales|e|a(?= al? ))|di(?:le|les|selo|ga|gale)|di(?= al? | que )|da(?:le|les|selo)?",
  refused: LEFT_OUT,
  lookedUp: `${LOOKED_UP}|(?:mir|revis|consult|comprueb|busc|le[ea])\\p{L}* (?:\\p{L}+ ){1,5}(?:y|luego|para)|si .*`,
  mine: "mis?|el|la|los|las|nuestr\\p{L}*|tod[oa]s?|est[eao]s?|es[eao]s?",
  facts: {
    contact: "telefonos?|(?:su|el|mi) (?:movil|celular)|numeros?(?! de (?:version|clientes|usuarios|pedidos?|tareas|reuniones|ventas|personas|errores|factura|referencia|seguimiento|semana|serie)(?!\\p{L}))|direcci\\p{L}+|cumpleanos|(?:datos de )?contactos?",
    money: "importes?|total(?:es)?|cuanto|cuesta|costo?s?|costes?|precios?|gast\\p{L}+|presupuestos?|facturas?|cifras?",
    code: "codigos?(?! fuente| de(?:l| la)? (?:app|aplicacion|web|proyecto))|localizador(?:es)?|referencias?|numeros? de serie|contrasenas?",
  },
  apps: {
    schedule: "mi (?:calendario|agenda)|(?:calendario|agenda) (?:de|para) (?:hoy|manana|(?:esta|la proxima) semana)|mis (?:citas|reuniones|eventos|planes)|lo que tengo", spending: "gastos|lo que (?:he )?gast\\p{L}+|recibos?|tickets? de compra", bills: "facturas?|recibos?|suscripciones|pagos", sharedcosts: "gastos|cost[eo]s|quien debe\\p{L}*|saldos?",
    people: "contactos?|datos de contacto", keepintouch: "contactos?|cumpleanos|ideas de regalos?", habits: "habitos?", belongings: "mis cosas|pertenencias|garantias?", trips: "viajes?|itinerario|reservas|lista de equipaje|plan de viaje",
    memory: "lo que (?:sabes|recuerdas)|tu memoria", chats: "chats?|conversacion(?:es)?", notes: "notas?|apuntes?", files: "archivos?|ficheros?|documentos?|pdf|hoja de calculo|tabla", tasks: "tareas?",
  },
  places: {
    board: "tableros?|tablon|pizarra|board|tareas?|tickets?|equipo|todos|proyecto|companer\\p{L}*|colegas",
    message: "(?:envi|mand|escrib|respond|contest|publi[cq]|compart|avis|invit|pregunt|reenvi)\\p{L}*|pas(?:ar?|e|a?l[eo]s?|a?selo)|cuent(?:ale|ales|e|a(?= al? ))|di(?:le|les|selo|ga|gale)|di(?= al? | que )|correos?|e-?mails?|mails?|mensajes?|equipo|todos|canal|chat|estado",
    form: "formularios?|(?:rellen|complet|reserv|envi|mand|escrib|solicit|pid|compr)\\p{L}*|pon\\p{L}*|sitio|web|pagina|registr\\p{L}*|inscri\\p{L}*",
  },
  search: "buscar|busca|busqueda|buscador",
};
