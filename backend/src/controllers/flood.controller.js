import {
  AiServiceError,
  assessAssam48hWithAiService,
  fetchAssam48hModelInfoWithAiService,
  fetchDistrictRainfallWithAiService,
  predictAssam48hWithAiService,
  predictFloodWithAiService,
} from '../services/aiFloodClient.js';

/**
 * Controller factory for POST /api/flood/predict.
 */
export const createFloodPredictController = (predictFn = predictFloodWithAiService) => {
  return async (req, res) => {
    try {
      const aiResult = await predictFn(req.validatedFloodInput);

      return res.status(200).json({
        success: true,
        data: aiResult,
        input: req.validatedFloodInput,
      });
    } catch (error) {
      if (error instanceof AiServiceError) {
        return res.status(error.statusCode).json({
          success: false,
          error: error.errorCode,
          message: error.message,
        });
      }

      return res.status(502).json({
        success: false,
        error: 'AI_SERVICE_ERROR',
        message: 'Unable to complete flood prediction via AI service.',
      });
    }
  };
};

/**
 * Controller factory for GET /api/flood/rainfall.
 */
export const createFloodRainfallController = (fetchRainfallFn = fetchDistrictRainfallWithAiService) => {
  return async (req, res) => {
    try {
      const rainfallData = await fetchRainfallFn(req.validatedRainfallQuery);

      return res.status(200).json({
        success: true,
        data: rainfallData,
      });
    } catch (error) {
      if (error instanceof AiServiceError) {
        return res.status(error.statusCode).json({
          success: false,
          error: error.errorCode,
          message: error.message,
        });
      }

      return res.status(502).json({
        success: false,
        error: 'AI_SERVICE_ERROR',
        message: 'Unable to retrieve district rainfall data via AI service.',
      });
    }
  };
};

export const createAssam48hPredictController = (predictFn = predictAssam48hWithAiService) => {
  return async (req, res) => {
    try {
      const aiResult = await predictFn(req.validatedAssam48hInput);
      return res.status(200).json({
        success: true,
        data: aiResult,
        input: req.validatedAssam48hInput,
      });
    } catch (error) {
      if (error instanceof AiServiceError) {
        return res.status(error.statusCode).json({
          success: false,
          error: error.errorCode,
          message: error.message,
        });
      }
      return res.status(502).json({
        success: false,
        error: 'AI_SERVICE_ERROR',
        message: 'Unable to complete Assam 48-hour flood prediction via AI service.',
      });
    }
  };
};

export const createAssam48hAssessController = (assessFn = assessAssam48hWithAiService) => {
  return async (req, res) => {
    try {
      const aiResult = await assessFn(req.validatedAssam48hAssessInput);
      return res.status(200).json({
        success: true,
        data: aiResult,
      });
    } catch (error) {
      if (error instanceof AiServiceError) {
        return res.status(error.statusCode).json({
          success: false,
          error: error.errorCode,
          message: error.message,
        });
      }
      return res.status(502).json({
        success: false,
        error: 'AI_SERVICE_ERROR',
        message: 'Unable to complete Assam 48-hour flood assessment via AI service.',
      });
    }
  };
};

export const createAssam48hModelInfoController = (infoFn = fetchAssam48hModelInfoWithAiService) => {
  return async (_req, res) => {
    try {
      const info = await infoFn();
      return res.status(200).json({
        success: true,
        data: info,
      });
    } catch (error) {
      if (error instanceof AiServiceError) {
        return res.status(error.statusCode).json({
          success: false,
          error: error.errorCode,
          message: error.message,
        });
      }
      return res.status(502).json({
        success: false,
        error: 'AI_SERVICE_ERROR',
        message: 'Unable to retrieve Assam 48-hour model metadata via AI service.',
      });
    }
  };
};

export const predictFlood = createFloodPredictController();
export const getFloodDistrictRainfall = createFloodRainfallController();
export const predictAssam48hFlood = createAssam48hPredictController();
export const assessAssam48hFlood = createAssam48hAssessController();
export const getAssam48hModelInfo = createAssam48hModelInfoController();
