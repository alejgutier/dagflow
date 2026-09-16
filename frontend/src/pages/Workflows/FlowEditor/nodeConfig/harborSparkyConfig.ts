export const HARBOR_OPERATIONS = [
  {
    value: "migrate_to_cdp",
    labelEs: "Migrar OnPrem → CDP",
    labelEn: "Migrate OnPrem → CDP",
    descriptionEs: "Copia una o varias tablas desde un DSN OnPrem hacia un DSN CDP.",
    descriptionEn: "Copies one or more tables from an OnPrem DSN to a CDP DSN.",
  },
  {
    value: "migrate_to_onprem",
    labelEs: "Migrar CDP → OnPrem",
    labelEn: "Migrate CDP → OnPrem",
    descriptionEs: "Copia una o varias tablas desde CDP hacia OnPrem.",
    descriptionEn: "Copies one or more tables from CDP to OnPrem.",
  },
  {
    value: "download_onprem",
    labelEs: "Descargar desde OnPrem",
    labelEn: "Download from OnPrem",
    descriptionEs: "Descarga una o varias tablas OnPrem a archivos CSV o Parquet.",
    descriptionEn: "Downloads one or more OnPrem tables into CSV or Parquet files.",
  },
  {
    value: "download_cdp",
    labelEs: "Descargar desde CDP",
    labelEn: "Download from CDP",
    descriptionEs: "Descarga archivos desde CDP al equipo servidor.",
    descriptionEn: "Downloads files from CDP to the server machine.",
  },
];
export const HARBOR_PARTITION_MODES = [
  { value: "none", labelEs: "Tabla completa", labelEn: "Full table" },
  { value: "list", labelEs: "Particiones puntuales", labelEn: "Specific partitions" },
  { value: "range", labelEs: "Rango de particiones", labelEn: "Partition range" },
  { value: "per_table", labelEs: "Filtro por tabla", labelEn: "Per-table filter" },
];
export const SPARKY_HOSTNAMES = [
  "sbmdeblze003.bancolombia.corp",
  "sbmdeblze004.bancolombia.corp",
];
export const SPARKY_WRITE_MODES = ["overwrite", "append"] as const;
