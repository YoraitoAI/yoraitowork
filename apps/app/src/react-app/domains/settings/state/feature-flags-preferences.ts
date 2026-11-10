import { useCallback } from "react";

import { isYoraitoDistribution } from "@/app/lib/distribution";
import { nativeFilePickerEnabled } from "../../session/surface/composer/composer-native-file-picker";
import { useLocal } from "../../../kernel/local-provider";

export function useFeatureFlagsPreferences() {
  const { prefs, setPrefs } = useLocal();

  const workspaceRunModeEnabled = prefs.featureFlags?.workspaceRunMode === true;
  const toggleWorkspaceRunMode = useCallback(() => {
    setPrefs((previous) => ({
      ...previous,
      featureFlags: {
        ...previous.featureFlags,
        workspaceRunMode: !previous.featureFlags?.workspaceRunMode,
      },
    }));
  }, [setPrefs]);

  const composerNativeFilePickerEnabled = nativeFilePickerEnabled(prefs.featureFlags?.composerNativeFilePicker, isYoraitoDistribution());
  const toggleComposerNativeFilePicker = useCallback(() => {
    setPrefs((previous) => ({
      ...previous,
      featureFlags: {
        ...previous.featureFlags,
        composerNativeFilePicker: !nativeFilePickerEnabled(previous.featureFlags?.composerNativeFilePicker, isYoraitoDistribution()),
      },
    }));
  }, [setPrefs]);

  return {
    composerNativeFilePickerEnabled,
    toggleComposerNativeFilePicker,
    workspaceRunModeEnabled,
    toggleWorkspaceRunMode,
  };
}
