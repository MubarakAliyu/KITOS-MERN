import { apiClient } from "./client";

/**
 * Returns one quiz with its questions, for the editor.
 *
 * `GET /quizzes/:id`. The Edit Quiz modal used to call this path when the
 * API had no such route, so it answered 404 and the modal showed "Failed to
 * load quiz details" over an empty form. Staff only — the response carries
 * the correct answers.
 */
export async function getQuiz(quizId) {
  const { data } = await apiClient.get(`/quizzes/${quizId}`);
  return data;
}

/** Returns the questions for a quiz. */
export async function getQuizQuestions(quizId) {
  const { data } = await apiClient.get(`/quizzes/${quizId}/questions`);
  return data;
}

/**
 * Submits answers and returns the graded result.
 * @param {{ quiz_id: string, answers: Record<string, string> }} payload
 */
export async function submitQuiz(payload) {
  const { data } = await apiClient.post("/quiz/submit", payload);
  return data;
}
