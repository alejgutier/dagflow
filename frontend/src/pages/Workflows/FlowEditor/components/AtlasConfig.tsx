import { AtlasYamlConfig } from "../AtlasYamlConfig";

type Tr = (es: string, en: string) => string;

interface AtlasConfigProps {
  sessionKey: string;
  config: Record<string, unknown>;
  setCfg: (key: string, value: unknown) => void;
  workflowParameters: Record<string, unknown>;
  tr: Tr;
}

export function AtlasConfig({
  sessionKey,
  config,
  setCfg,
  workflowParameters,
  tr,
}: AtlasConfigProps) {
  return (
    <AtlasYamlConfig
      sessionKey={sessionKey}
      config={config}
      setCfg={setCfg}
      workflowParameters={workflowParameters}
      tr={tr}
    />
  );
}
