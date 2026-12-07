import express from "express";
import { tenantDbMiddleware } from "#middlewares/ownDB.middleware.js";
import * as Dashboard2Controller from "./dashboard-2.controller.js";
const dashboard2Routes = express.Router();
dashboard2Routes.post("/", tenantDbMiddleware, Dashboard2Controller.overview);
export default dashboard2Routes;
