<template>
  <call-result-container>
    <template #title>{{ t('evaluation.title') }}</template>

    <template #main>{{ t('evaluation.message') }}</template>

    <template #actions>
      <wt-button color="success" @click="sendEvaluation(EvaluationValues.Good)">
        <wt-icon icon="like" color="on-dark"/>
        {{t('evaluation.good')}}
      </wt-button>

      <wt-button color="error" @click="sendEvaluation(EvaluationValues.Bad)">
        <wt-icon icon="dislike" color="on-dark" />
        {{ t('evaluation.bad')}}
      </wt-button>
    </template>
  </call-result-container>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { inject } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AppConfig } from '../../appConfig/types/AppConfig';
import { useAuthStore } from '../../auth/stores/auth';
import CallResultContainer from '../../evaluation/components/shared/call-result-container.vue';
import { EvaluationAPI } from '../api/evaluation';
import {
	EvaluationValues,
	type EvaluationValuesType,
} from '../enums/EvaluationValues';

const emit = defineEmits<{
	'change-view': [
		view: EvaluationValuesType,
	];
}>();

const { t } = useI18n();
const config = inject<AppConfig>('$config') as AppConfig;

const authStore = useAuthStore();
const { meetingId } = storeToRefs(authStore);

const sendEvaluation = async (value: EvaluationValuesType) => {
	const gradeKey = value === EvaluationValues.Good ? 'goodGrade' : 'badGrade';
	try {
		await EvaluationAPI.post(
			{
				url: `${config?.evaluation.endpointUrl}/${encodeURIComponent(meetingId.value)}/satisfaction`,
			},
			{
				satisfaction: String(config?.evaluation[gradeKey]),
			},
		);
		emit('change-view', EvaluationValues.Good);
	} catch (error) {
		console.error('Error sending good evaluation:', error);
		emit('change-view', EvaluationValues.Good);
	}
};
</script>

<style lang="scss" scoped>
.wt-button {
  width: 100%;
}
</style>
