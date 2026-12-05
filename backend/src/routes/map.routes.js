import express from 'express';
import {
  getMapLayers,
  getNearbyHazards,
  getDistrictBoundaries,
} from '../controllers/map.controller.js';

const router = express.Router();

router.get('/layers', getMapLayers);
router.get('/nearby', getNearbyHazards);
router.get('/boundaries', getDistrictBoundaries);

export default router;
