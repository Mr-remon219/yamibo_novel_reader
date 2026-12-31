import React from 'react';
import { useSnapshot } from "valtio/react";
import { appStore } from "../store/appStore";
import WebViewScriptSandBox from "./WebViewScriptSandBox";

const WebViewManager: React.FC = () => {
  const { scriptRequest } = useSnapshot(appStore);
  const hashes = Object.keys(scriptRequest);
  if (hashes.length === 0) {
    return null;
  }
  return (
    <>
      {hashes.map((hash) => (
        <WebViewScriptSandBox key={hash} hash={hash} />
      ))}
    </>
  );
};

export default React.memo(WebViewManager);
