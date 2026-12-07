import * as Dashboard2Service from "./dashboard-2.service.js";
import { failureResponse, successResponse } from "#shared/utils/apiResponse.js";
export const overview = async (req, res) => {
  try {
    const data = await Dashboard2Service.getOverview(req.user, req.body || {});
    return successResponse(res, { code: 1004, httpStatus: 200, data: { data } });
  } catch (error) {
    console.error("Dashboard 2 error:", error);
    return failureResponse(res, { code: 2008, httpStatus: 500, message: error.message });
  }
};
