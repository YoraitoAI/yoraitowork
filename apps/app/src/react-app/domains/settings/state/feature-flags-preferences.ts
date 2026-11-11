import { useCallback } from "react";

import { isYoraitoDistribution, localFlag } from "@/app/lib/distribution";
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

  const financeFlowsSimpleEnabled = localFlag(prefs.featureFlags?.financeFlowsSimple);
  const toggleFinanceFlowsSimple = useCallback(() => {
    setPrefs((previous) => ({
      ...previous,
      featureFlags: {
        ...previous.featureFlags,
        financeFlowsSimple: !localFlag(previous.featureFlags?.financeFlowsSimple),
      },
    }));
  }, [setPrefs]);

  const hideCloudDestinationsEnabled = localFlag(prefs.featureFlags?.hideCloudDestinations);
  const toggleHideCloudDestinations = useCallback(() => {
    setPrefs((previous) => ({
      ...previous,
      featureFlags: {
        ...previous.featureFlags,
        hideCloudDestinations: !localFlag(previous.featureFlags?.hideCloudDestinations),
      },
    }));
  }, [setPrefs]);

  return {
    hideCloudDestinationsEnabled,
    toggleHideCloudDestinations,
    financeFlowsSimpleEnabled,
    toggleFinanceFlowsSimple,
    composerNativeFilePickerEnabled,
    toggleComposerNativeFilePicker,
    workspaceRunModeEnabled,
    toggleWorkspaceRunMode,
  };
}
