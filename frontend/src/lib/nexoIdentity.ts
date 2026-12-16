import {comparisonKinds, sourceKey, validationError, type Comparison, type Identity, type Source, type Tables} from "./nexo";

export const blankIdentity = (): Identity => ({
  comparisons:[{left:"",right:"",kind:"name"},{left:"",right:"",kind:"email"}],
  output_columns:[], threshold:0.98, margin:0.1, prior:0.5,
});

export function identityTables(seed:Tables):Tables {
  return {sources:seed.sources.slice(0,2),dates:seed.dates.slice(0,2),keys:[[],[]]};
}

const aliases: Partial<Record<Comparison["kind"],string[]>> = {
  name:["nombre","nombres","nombrecompleto","name","fullname"],
  email:["correo","correoelectronico","email","mail"],
  document:["documento","numerodocumento","cedula","document","documentnumber"],
  phone:["telefono","celular","movil","phone","mobile","phonenumber"],
  date:["fechanacimiento","fechadenacimiento","birthdate","dateofbirth","dob"],
  address:["direccion","domicilio","address","streetaddress"],
};
const normalize = (text:string) => text.toLowerCase().normalize("NFD").replace(/[^a-z]/g,"");

// Suggestions use column names only. Avoid ambiguous candidates and never select outputs.
export function suggestComparisons(left:string[], right:string[]):Comparison[] {
  const single = (keys:string[],names:string[]) => {
    const options = keys.filter(k => names.includes(normalize(k)));
    return options.length === 1 ? options[0] : undefined;
  };
  return comparisonKinds.flatMap(kind => {
    const names = aliases[kind];
    if (!names) return [];
    const a = single(left,names), b = single(right,names);
    return a && b ? [{left:a,right:b,kind}] : [];
  });
}

export function identityError(draft:Tables, items:Source[], identity:Identity, tr:(es:string,en:string)=>string) {
  if (draft.sources.length !== 2 || draft.keys.some(k => k.length))
    return tr("Usa dos fuentes sin llaves manuales.","Use two sources without manual keys.");
  const invalid = validationError(draft,items,tr);
  if (invalid) return invalid;
  if (Boolean(draft.dates[0]) !== Boolean(draft.dates[1]))
    return tr("Elige las dos fechas o deja ambas vacías.","Pick both dates or leave both blank.");
  const sources = draft.sources.map(r => items.find(s => sourceKey(s) === sourceKey(r))!);
  const {comparisons,output_columns,threshold,prior,margin} = identity;
  if (comparisons.length < 2 || comparisons.length > 6)
    return tr("Usa de dos a seis comparaciones.","Use two to six comparisons.");
  for (const [index,side] of (["left","right"] as const).entries()) {
    const fields = comparisons.map(c => c[side]);
    if (fields.some(field => !field || !Object.hasOwn(sources[index].schema,field)))
      return tr("Elige ambos campos en cada comparación.","Pick both fields in each comparison.");
    if (fields.some(field => field === draft.dates[index]))
      return tr("Las fechas de corte y disponibilidad no pueden usarse como señales.","Cutoff and availability dates cannot be signals.");
    if (new Set(fields).size !== fields.length)
      return tr("Usa cada campo una sola vez por fuente.","Use each field only once per source.");
  }
  if (new Set(comparisons.map(c => c.kind)).size < 2)
    return tr("Usa al menos dos tipos de comparación distintos.","Use at least two different comparison types.");
  if (output_columns.length < 1 || output_columns.length > 32 || new Set(output_columns).size !== output_columns.length ||
      output_columns.some(column => !column || !Object.hasOwn(sources[1].schema,column)))
    return tr("Selecciona entre 1 y 32 columnas de la segunda fuente.","Select 1 to 32 columns from the second source.");
  if (["nexo_estado","nexo_probabilidad",...output_columns.map(k => "t2__"+k)].some(k => Object.hasOwn(sources[0].schema,k)))
    return tr("La base ya incluye un nombre de salida reservado. Revisa las fuentes.","The base already includes a reserved output name. Check the sources.");
  if (!(threshold >= 0.95 && threshold <= 0.9999))
    return tr("El umbral debe estar entre 0,95 y 0,9999.","Threshold must be between 0.95 and 0.9999.");
  if (!(margin >= 0.05 && margin <= 0.5 && prior >= 0.05 && prior <= 0.95))
    return tr("Revisa la probabilidad previa y el margen en parámetros avanzados.","Check the prior and margin in advanced parameters.");
  return "";
}
