import { AtlasYamlConfig } from "../AtlasYamlConfig";

type Tr = (es: string, en: string) => string;

interface AtlasConfigProps {
  config: Record<string, unknown>;
  setCfg: (key: string, value: unknown) => void;
  workflowParameters: Record<string, unknown>;
  tr: Tr;
}

export function AtlasConfig({
  config,
  setCfg,
  workflowParameters,
  tr,
}: AtlasConfigProps) {
  return (
    <AtlasYamlConfig
      config={config}
      setCfg={setCfg}
      workflowParameters={workflowParameters}
      tr={tr}
    />
  );
}
